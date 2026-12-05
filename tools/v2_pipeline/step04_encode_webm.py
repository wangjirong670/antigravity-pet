"""Step 04: Transcode step03 1080x1080 masters into 4K HiDPI 540x540 VP9+Alpha playback WebMs."""

from __future__ import annotations

import argparse
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, grey_dilation

from common import (
    DEFAULT_FPS,
    DEFAULT_WORKERS,
    FFMPEG,
    STEP03_DIR,
    STEP04_DIR,
    filter_by_only,
    is_valid_webm,
    probe_video,
    read_exact,
)

DEFAULT_SIZE = 720
DEFAULT_CRF = 32
DEFAULT_OUTLINE_PX = 2.0
DEFAULT_OUTLINE_COLOR = "#1e1828"
DEFAULT_CHOKE_LOW = 40


def _parse_hex_color(color: str) -> np.ndarray:
    c = color.strip().lstrip("#")
    if len(c) != 6:
        raise ValueError(f"Invalid hex color: {color!r}")
    return np.array([int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)], dtype=np.float32)


def _circular_footprint(radius: int) -> np.ndarray:
    yy, xx = np.ogrid[-radius : radius + 1, -radius : radius + 1]
    return (xx * xx + yy * yy) <= (radius * radius)


def _apply_choke_and_outline(
    rgba: np.ndarray,
    outline_px: float,
    outline_rgb: np.ndarray,
    choke_low: int,
    footprint: np.ndarray | None,
) -> np.ndarray:
    """Choke weak outer alpha fringe and composite foreground OVER a continuous grayscale-dilated outline.

    Zero binary thresholding: preserves subpixel anti-aliased smoothness and temporal stability.
    Applied at 1080x1080 master resolution prior to Lanczos downscale to 540x540.
    """
    rgb = rgba[..., :3].astype(np.float32)
    alpha_u8 = rgba[..., 3].astype(np.float32)

    if choke_low > 0:
        fg_a = np.clip((alpha_u8 - choke_low) / (255.0 - choke_low), 0.0, 1.0)
    else:
        fg_a = alpha_u8 / 255.0

    if outline_px <= 0 or footprint is None:
        out = np.empty_like(rgba)
        out[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
        out[..., 3] = np.clip(fg_a * 255.0, 0, 255).astype(np.uint8)
        return out

    # Continuous grayscale dilation + Gaussian smoothing (zero binary stair-stepping)
    a_base = gaussian_filter(fg_a, sigma=0.55)
    dilated = grey_dilation(a_base, footprint=footprint)
    outline_a = gaussian_filter(dilated, sigma=0.95)
    outline_a = np.clip((outline_a - 0.05) / 0.85, 0.0, 1.0)

    # Porter-Duff: choked foreground OVER continuous anti-aliased outline
    fg_a3 = fg_a[..., None]
    ol_a3 = outline_a[..., None]
    out_a = fg_a3 + ol_a3 * (1.0 - fg_a3)
    out_rgb = np.where(
        out_a > 1e-5,
        (rgb * fg_a3 + outline_rgb[None, None, :] * ol_a3 * (1.0 - fg_a3)) / np.maximum(out_a, 1e-5),
        0.0,
    )

    out = np.empty_like(rgba)
    out[..., :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
    out[..., 3] = np.clip(out_a[..., 0] * 255.0, 0, 255).astype(np.uint8)
    return out


def _encode_direct(src: Path, dst: Path, crf: int, size: int) -> None:
    cmd = [
        FFMPEG,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-c:v",
        "libvpx-vp9",
        "-i",
        str(src),
        "-vf",
        f"scale={size}:{size}:flags=lanczos,format=yuva420p",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-b:v",
        "0",
        "-crf",
        str(crf),
        "-auto-alt-ref",
        "0",
        "-row-mt",
        "1",
        "-r",
        str(DEFAULT_FPS),
        "-an",
        str(dst),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"step04_encode_webm failed for {src.name}: {res.stderr.strip()}")


def _encode_processed(
    src: Path,
    dst: Path,
    crf: int,
    size: int,
    loop_blend: int,
    outline_px: float,
    outline_color: str,
    choke_low: int,
) -> None:
    """Decode master RGBA, apply choke + continuous soft outline at 1080p, optional loop-blend, then Lanczos VP9+Alpha."""
    w, h, fps, _ = probe_video(src)
    if fps <= 0:
        fps = float(DEFAULT_FPS)
    outline_rgb = _parse_hex_color(outline_color)
    footprint = _circular_footprint(max(1, int(round(outline_px)))) if outline_px > 0 else None

    p_dec = subprocess.Popen(
        [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-c:v",
            "libvpx-vp9",
            "-i",
            str(src),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ],
        stdout=subprocess.PIPE,
    )
    assert p_dec.stdout is not None
    frame_bytes = w * h * 4
    frames: list[np.ndarray] = []
    try:
        while True:
            buf = read_exact(p_dec.stdout, frame_bytes)
            if len(buf) < frame_bytes:
                break
            rgba = np.frombuffer(buf, np.uint8).reshape(h, w, 4)
            if outline_px > 0 or choke_low > 0:
                rgba = _apply_choke_and_outline(rgba, outline_px, outline_rgb, choke_low, footprint)
            else:
                rgba = rgba.copy()
            frames.append(rgba)
    finally:
        p_dec.stdout.close()
    rc_dec = p_dec.wait()
    if rc_dec != 0 or not frames:
        raise RuntimeError(f"Failed decoding {src.name} (rc={rc_dec})")

    n = min(loop_blend, len(frames) // 2)
    if n > 0:
        total = len(frames)
        for i in range(n):
            weight = (i + 1) / (n + 1)
            tail = frames[total - n + i].astype(np.float32)
            head = frames[i].astype(np.float32)
            frames[total - n + i] = np.clip((1.0 - weight) * tail + weight * head, 0, 255).astype(np.uint8)

    p_enc = subprocess.Popen(
        [
            FFMPEG,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            f"{w}x{h}",
            "-r",
            f"{fps:.6g}",
            "-i",
            "-",
            "-vf",
            f"scale={size}:{size}:flags=lanczos,format=yuva420p",
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            "yuva420p",
            "-b:v",
            "0",
            "-crf",
            str(crf),
            "-auto-alt-ref",
            "0",
            "-row-mt",
            "1",
            "-r",
            str(DEFAULT_FPS),
            "-an",
            str(dst),
        ],
        stdin=subprocess.PIPE,
    )
    assert p_enc.stdin is not None
    try:
        for f in frames:
            p_enc.stdin.write(f.tobytes())
    finally:
        p_enc.stdin.close()
    rc_enc = p_enc.wait()
    if rc_enc != 0:
        raise RuntimeError(f"Failed encoding {dst.name} (rc={rc_enc})")


def _process_one(args: tuple[Path, Path, int, int, int, float, str, int, bool]) -> tuple[str, int, int, bool]:
    src, out_dir, crf, size, loop_blend, outline_px, outline_color, choke_low, force = args
    dst = out_dir / src.name
    src_size = src.stat().st_size
    if is_valid_webm(dst, src, min_size=10_000, force=force):
        return src.name, src_size, dst.stat().st_size, True
    if loop_blend > 0 or outline_px > 0 or choke_low > 0:
        _encode_processed(src, dst, crf, size, loop_blend, outline_px, outline_color, choke_low)
    else:
        _encode_direct(src, dst, crf, size)
    return src.name, src_size, dst.stat().st_size, False


def run(
    src_dir: Path = STEP03_DIR,
    out_dir: Path = STEP04_DIR,
    only: list[str] | None = None,
    crf: int = DEFAULT_CRF,
    size: int = DEFAULT_SIZE,
    loop_blend: int = 0,
    outline_px: float = DEFAULT_OUTLINE_PX,
    outline_color: str = DEFAULT_OUTLINE_COLOR,
    choke_low: int = DEFAULT_CHOKE_LOW,
    force: bool = False,
    workers: int = DEFAULT_WORKERS,
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    videos = filter_by_only(sorted(src_dir.glob("*.webm")), only)
    if not videos:
        print(f"[step04_encode_webm] No matching WebM masters found in {src_dir}")
        return 1

    tasks = [(v, out_dir, crf, size, loop_blend, outline_px, outline_color, choke_low, force) for v in videos]
    total = len(tasks)
    max_workers = min(workers, total)
    out_total = 0
    with ProcessPoolExecutor(max_workers=max_workers) as ex:
        for idx, (name, src_size, out_size, skipped) in enumerate(ex.map(_process_one, tasks), start=1):
            out_total += out_size
            tag = "SKIP" if skipped else "OK"
            print(
                f"[step04_encode_webm] [{idx}/{total}] {name} -> {tag} "
                f"({src_size / 1e6:.2f}MB -> {out_size / 1e3:.1f}KB)",
                flush=True,
            )
    print(f"[step04_encode_webm] Total step04 size ({total} clips): {out_total / 1e3:.1f}KB")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Step 04: Encode square VP9+Alpha playback WebMs.")
    parser.add_argument("--src", type=Path, default=STEP03_DIR)
    parser.add_argument("--out", type=Path, default=STEP04_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--crf", type=int, default=DEFAULT_CRF)
    parser.add_argument("--size", type=int, default=DEFAULT_SIZE, help="Output square resolution (default 720 for 4K HiDPI).")
    parser.add_argument("--loop-blend", type=int, default=0, help="Crossfade last N frames into first N frames.")
    parser.add_argument("--outline-px", type=float, default=DEFAULT_OUTLINE_PX, help="Outer outline radius at 1080p (0 disables).")
    parser.add_argument("--outline-color", default=DEFAULT_OUTLINE_COLOR, help="Outer outline hex color (default #1e1828).")
    parser.add_argument("--choke-low", type=int, default=DEFAULT_CHOKE_LOW, help="Clean weak fringe alpha < N (default 40).")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(
        args.src,
        args.out,
        args.only,
        args.crf,
        args.size,
        args.loop_blend,
        args.outline_px,
        args.outline_color,
        args.choke_low,
        args.force,
        args.workers,
    )


if __name__ == "__main__":
    raise SystemExit(main())
