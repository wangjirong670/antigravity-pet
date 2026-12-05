"""Step 02: HSV hue-range green-screen keying with despill -> transparent VP9 WebM."""

from __future__ import annotations

import argparse
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

try:
    from scipy.ndimage import label as _nd_label
except ImportError:  # pragma: no cover
    _nd_label = None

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

# HSV green-screen keying thresholds (AGENTS.md §3.2)
GREEN_HUE_MIN = 70.0
GREEN_HUE_MAX = 170.0
SAT_MIN = 0.15
VAL_MIN = 0.15
HUE_FEATHER = 6.0
DESPILL_HUE_MIN = 66.0
DESPILL_HUE_MAX = 178.0
MAX_ENCLOSED_HOLE_PX = 400
ENCLOSED_HOLE_MAX_MEAN_SAT = 0.75


def _fill_small_enclosed_holes(alpha: np.ndarray, sat: np.ndarray) -> np.ndarray:
    """Restore small enclosed low-saturation holes (e.g. iridescent star clip highlights).

    Any transparent component (< 128) that does not touch the image border, has
    area < MAX_ENCLOSED_HOLE_PX, and has mean HSV saturation < ENCLOSED_HOLE_MAX_MEAN_SAT
    is restored to opaque (255), while real pure-green background gaps between hair
    strands remain transparent.
    """
    if _nd_label is None:
        return alpha
    transparent = alpha < 128
    labeled, num_features = _nd_label(transparent)
    if num_features == 0:
        return alpha

    border_labels = np.unique(
        np.concatenate([labeled[0, :], labeled[-1, :], labeled[:, 0], labeled[:, -1]])
    )
    counts = np.bincount(labeled.ravel())
    sat_sums = np.bincount(labeled.ravel(), weights=sat.ravel())

    keep_transparent = np.zeros(num_features + 1, dtype=bool)
    keep_transparent[counts >= MAX_ENCLOSED_HOLE_PX] = True
    with np.errstate(divide="ignore", invalid="ignore"):
        mean_sat = np.where(counts > 0, sat_sums / np.maximum(counts, 1), 1.0)
    keep_transparent[mean_sat >= ENCLOSED_HOLE_MAX_MEAN_SAT] = True
    keep_transparent[border_labels] = True
    keep_transparent[0] = False  # 0 is foreground

    restore_mask = (labeled > 0) & (~keep_transparent[labeled])
    if not restore_mask.any():
        return alpha
    out = alpha.copy()
    out[restore_mask] = 255
    return out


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
    alpha: np.ndarray,
) -> np.ndarray:
    """Suppress green spill on foreground edges and semi-transparent fringes.

    Clamps green channel to max(R, B) on semi-transparent edges and green-tinted
    pixels within [DESPILL_HUE_MIN, DESPILL_HUE_MAX] so white cuffs/socks/hair
    have zero green halo while leaving warm yellows (hue <= 65) untouched.
    """
    out = frame.copy()
    r = out[..., 0].astype(np.float32)
    g = out[..., 1].astype(np.float32)
    b = out[..., 2].astype(np.float32)

    rb_max = np.maximum(r, b)
    edge_or_green = (alpha < 255) | ((hue >= DESPILL_HUE_MIN) & (hue <= DESPILL_HUE_MAX))
    mask = edge_or_green & (g > rb_max)
    out[..., 1] = np.where(mask, rb_max, g).astype(np.uint8)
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
    """Key green screen out of src MP4 and write transparent VP9 WebM to dst."""
    w, h, fps, _ = probe_video(src)
    # Ensure even dimensions for yuva420p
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
            "30",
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
            # Soft feathering near SAT_MIN / VAL_MIN boundary for cleaner anti-aliased edges
            sat_factor = np.clip((sat - (SAT_MIN - 0.04)) / 0.04, 0.0, 1.0)
            val_factor = np.clip((val - (VAL_MIN - 0.04)) / 0.04, 0.0, 1.0)
            bg_strength = in_hue * sat_factor * val_factor
            alpha = np.clip((1.0 - bg_strength) * 255.0, 0, 255).astype(np.uint8)
            alpha = _fill_small_enclosed_holes(alpha, sat)

            despilled = _despill_rgb(frame, hue, alpha)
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
    parser = argparse.ArgumentParser(description="Step 02: HSV green-screen keying + despill.")
    parser.add_argument("--src", type=Path, default=RAW_MP4_DIR)
    parser.add_argument("--out", type=Path, default=STEP02_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(args.src, args.out, args.only, args.force, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
