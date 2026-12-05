"""Step 02: Continuous soft color-difference green-screen keying + despill -> high-quality VP9 WebM."""

from __future__ import annotations

import argparse
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from common import (
    DEFAULT_WORKERS,
    FFMPEG,
    RAW_MP4_DIR,
    STEP02_DIR,
    filter_by_only,
    is_valid_webm,
    probe_video,
    read_exact,
)

# Continuous HSV + green-dominance keying thresholds (protects ~180° cyan highlights)
GREEN_HUE_MIN = 75.0
GREEN_HUE_MAX = 150.0
HUE_FEATHER = 8.0
SAT_RAMP_LO = 0.10
SAT_RAMP_HI = 0.28
VAL_RAMP_LO = 0.10
VAL_RAMP_HI = 0.25
GREEN_DOM_LO = 0.05
GREEN_DOM_HI = 0.33
DESPILL_HUE_MIN = 70.0
DESPILL_HUE_MAX = 160.0
DESPILL_FEATHER = 6.0
STEP02_CRF = 12


def _rgb_to_hsv(frame: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized rgb24 (H, W, 3) -> hue [0, 360), sat [0, 1], val [0, 1]."""
    r = frame[..., 0].astype(np.float32) / 255.0
    g = frame[..., 1].astype(np.float32) / 255.0
    b = frame[..., 2].astype(np.float32) / 255.0
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    delta = mx - mn
    nz = delta > 0
    safe_delta = np.where(nz, delta, 1.0)

    hr = 60.0 * (((g - b) / safe_delta) % 6.0)
    hg = 60.0 * (((b - r) / safe_delta) + 2.0)
    hb = 60.0 * (((r - g) / safe_delta) + 4.0)

    hue = np.where(
        (mx == r) & nz,
        hr,
        np.where((mx == g) & nz, hg, np.where((mx == b) & nz, hb, 0.0)),
    )
    sat = np.where(mx > 0, delta / np.maximum(mx, 1e-6), 0.0)
    return hue, sat, mx


def _despill_rgb(
    frame: np.ndarray,
    hue: np.ndarray,
    alpha_f: np.ndarray,
) -> np.ndarray:
    """Smoothly suppress green spill on green hues and semi-transparent edges."""
    out = frame.copy()
    r = out[..., 0].astype(np.float32)
    g = out[..., 1].astype(np.float32)
    b = out[..., 2].astype(np.float32)

    rb_max = np.maximum(r, b)
    hue_w = np.clip((hue - (DESPILL_HUE_MIN - DESPILL_FEATHER)) / DESPILL_FEATHER, 0.0, 1.0) * np.clip(
        ((DESPILL_HUE_MAX + DESPILL_FEATHER) - hue) / DESPILL_FEATHER, 0.0, 1.0
    )
    edge_w = np.clip((0.99 - alpha_f) / 0.20, 0.0, 1.0)
    weight = np.maximum(hue_w, edge_w)

    g_clamped = np.minimum(g, rb_max)
    g_out = g * (1.0 - weight) + g_clamped * weight
    out[..., 1] = np.clip(g_out, 0, 255).astype(np.uint8)
    return out


def _rgb_to_yuv420(frame: np.ndarray, width: int, height: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Convert rgb24 (H, W, 3) to BT.601 limited-range Y, U, V planes."""
    r = frame[..., 0].astype(np.float32)
    g = frame[..., 1].astype(np.float32)
    b = frame[..., 2].astype(np.float32)

    y = np.clip(16.0 + 0.257 * r + 0.504 * g + 0.098 * b, 16, 235).astype(np.uint8)
    u = np.clip(128.0 - 0.148 * r - 0.291 * g + 0.439 * b, 16, 240)
    v = np.clip(128.0 + 0.439 * r - 0.368 * g - 0.071 * b, 16, 240)

    u_sub = u.reshape(height // 2, 2, width // 2, 2).mean(axis=(1, 3)).astype(np.uint8)
    v_sub = v.reshape(height // 2, 2, width // 2, 2).mean(axis=(1, 3)).astype(np.uint8)
    return y, u_sub, v_sub


def convert_video(src: Path, dst: Path) -> tuple[int, int]:
    """Key green screen out of src MP4 with continuous soft matte and write VP9+Alpha WebM."""
    w, h, fps, _ = probe_video(src)
    w_even = (w // 2) * 2
    h_even = (h // 2) * 2

    p1 = subprocess.Popen(
        [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-vf",
            f"scale={w_even}:{h_even}",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ],
        stdout=subprocess.PIPE,
    )
    p2 = subprocess.Popen(
        [
            FFMPEG,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "yuva420p",
            "-s",
            f"{w_even}x{h_even}",
            "-r",
            f"{fps:.6g}",
            "-i",
            "-",
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            "yuva420p",
            "-crf",
            str(STEP02_CRF),
            "-b:v",
            "0",
            "-auto-alt-ref",
            "0",
            "-row-mt",
            "1",
            "-deadline",
            "good",
            "-cpu-used",
            "4",
            "-an",
            str(dst),
        ],
        stdin=subprocess.PIPE,
    )

    frame_size = w_even * h_even * 3
    lo = GREEN_HUE_MIN - HUE_FEATHER
    hi = GREEN_HUE_MAX + HUE_FEATHER

    assert p1.stdout is not None and p2.stdin is not None
    try:
        while True:
            buf = read_exact(p1.stdout, frame_size)
            if len(buf) < frame_size:
                break
            frame = np.frombuffer(buf, np.uint8).reshape(h_even, w_even, 3)
            hue, sat, val = _rgb_to_hsv(frame)

            in_hue = np.clip((hue - lo) / HUE_FEATHER, 0.0, 1.0) * np.clip(
                (hi - hue) / HUE_FEATHER, 0.0, 1.0
            )
            sat_w = np.clip((sat - SAT_RAMP_LO) / (SAT_RAMP_HI - SAT_RAMP_LO), 0.0, 1.0)
            val_w = np.clip((val - VAL_RAMP_LO) / (VAL_RAMP_HI - VAL_RAMP_LO), 0.0, 1.0)

            r_f = frame[..., 0].astype(np.float32) / 255.0
            g_f = frame[..., 1].astype(np.float32) / 255.0
            b_f = frame[..., 2].astype(np.float32) / 255.0
            greenness = np.maximum(0.0, g_f - np.maximum(r_f, b_f))
            bg_green = np.clip((greenness - GREEN_DOM_LO) / (GREEN_DOM_HI - GREEN_DOM_LO), 0.0, 1.0)

            bg_strength = bg_green * in_hue * sat_w * val_w
            alpha_f = 1.0 - bg_strength
            # Smooth 2x2 yuv420p chroma stair-steps, then gently tighten contrast
            alpha_f = gaussian_filter(alpha_f, sigma=0.65)
            alpha_f = np.clip((alpha_f - 0.06) / 0.88, 0.0, 1.0)
            alpha = np.clip(alpha_f * 255.0, 0, 255).astype(np.uint8)

            despilled = _despill_rgb(frame, hue, alpha_f)
            y, u, v = _rgb_to_yuv420(despilled, w_even, h_even)
            p2.stdin.write(y.tobytes() + u.tobytes() + v.tobytes() + alpha.tobytes())
    finally:
        p1.stdout.close()
        p2.stdin.close()

    rc1 = p1.wait()
    rc2 = p2.wait()
    if rc1 != 0 or rc2 != 0:
        raise RuntimeError(f"step02_chroma failed (rc1={rc1}, rc2={rc2}) for {src.name}")
    return w_even, h_even


def _process_one(args: tuple[Path, Path, bool]) -> tuple[str, str]:
    src, out_dir, force = args
    dst = out_dir / f"{src.stem}.webm"
    if is_valid_webm(dst, src, min_size=50_000, force=force):
        return src.name, "SKIP"
    w, h = convert_video(src, dst)
    return src.name, f"OK ({w}x{h}, {dst.stat().st_size / 1e6:.2f}MB)"


def run(
    src_dir: Path = RAW_MP4_DIR,
    out_dir: Path = STEP02_DIR,
    only: list[str] | None = None,
    force: bool = False,
    workers: int = DEFAULT_WORKERS,
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    videos = filter_by_only(sorted(src_dir.glob("*.mp4")), only)
    if not videos:
        print(f"[step02_chroma] No matching MP4 files found in {src_dir}")
        return 1

    tasks = [(v, out_dir, force) for v in videos]
    total = len(tasks)
    max_workers = min(workers, total)
    with ProcessPoolExecutor(max_workers=max_workers) as ex:
        for idx, (name, status) in enumerate(ex.map(_process_one, tasks), start=1):
            print(f"[step02_chroma] [{idx}/{total}] {name} -> {status}", flush=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Step 02: Continuous soft green-screen keying + despill.")
    parser.add_argument("--src", type=Path, default=RAW_MP4_DIR)
    parser.add_argument("--out", type=Path, default=STEP02_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(args.src, args.out, args.only, args.force, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
