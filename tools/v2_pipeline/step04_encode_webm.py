"""Step 04: Transcode step03 1080x1080 masters into 4K HiDPI 540x540 VP9+Alpha playback WebMs."""

from __future__ import annotations

import argparse
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from common import (
    DEFAULT_FPS,
    DEFAULT_WORKERS,
    FFMPEG,
    STEP03_DIR,
    STEP04_DIR,
    filter_by_only,
    is_valid_webm,
    read_exact,
)

TARGET_W = 540
TARGET_H = 540
DEFAULT_CRF = 35


def _encode_direct(src: Path, dst: Path, crf: int) -> None:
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
        f"scale={TARGET_W}:{TARGET_H}:flags=lanczos,format=yuva420p",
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


def _encode_with_loop_blend(src: Path, dst: Path, crf: int, loop_blend: int) -> None:
    """Decode scaled RGBA frames, crossfade last N frames into first N frames, and encode VP9+Alpha."""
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
            "-vf",
            f"scale={TARGET_W}:{TARGET_H}:flags=lanczos",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ],
        stdout=subprocess.PIPE,
    )
    assert p_dec.stdout is not None
    frame_bytes = TARGET_W * TARGET_H * 4
    frames: list[np.ndarray] = []
    try:
        while True:
            buf = read_exact(p_dec.stdout, frame_bytes)
            if len(buf) < frame_bytes:
                break
            frames.append(np.frombuffer(buf, np.uint8).reshape(TARGET_H, TARGET_W, 4).copy())
    finally:
        p_dec.stdout.close()
    rc_dec = p_dec.wait()
    if rc_dec != 0 or not frames:
        raise RuntimeError(f"Failed decoding {src.name} for loop-blend (rc={rc_dec})")

    n = min(loop_blend, len(frames) // 2)
    if n > 0:
        total = len(frames)
        for i in range(n):
            w = (i + 1) / (n + 1)
            tail = frames[total - n + i].astype(np.float32)
            head = frames[i].astype(np.float32)
            frames[total - n + i] = np.clip((1.0 - w) * tail + w * head, 0, 255).astype(np.uint8)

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
            f"{TARGET_W}x{TARGET_H}",
            "-r",
            str(DEFAULT_FPS),
            "-i",
            "-",
            "-vf",
            "format=yuva420p",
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
        raise RuntimeError(f"Failed encoding {dst.name} after loop-blend (rc={rc_enc})")


def _process_one(args: tuple[Path, Path, int, int, bool]) -> tuple[str, int, int, bool]:
    src, out_dir, crf, loop_blend, force = args
    dst = out_dir / src.name
    src_size = src.stat().st_size
    if is_valid_webm(dst, src, min_size=10_000, force=force):
        return src.name, src_size, dst.stat().st_size, True
    if loop_blend > 0:
        _encode_with_loop_blend(src, dst, crf, loop_blend)
    else:
        _encode_direct(src, dst, crf)
    return src.name, src_size, dst.stat().st_size, False


def run(
    src_dir: Path = STEP03_DIR,
    out_dir: Path = STEP04_DIR,
    only: list[str] | None = None,
    crf: int = DEFAULT_CRF,
    loop_blend: int = 0,
    force: bool = False,
    workers: int = DEFAULT_WORKERS,
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    videos = filter_by_only(sorted(src_dir.glob("*.webm")), only)
    if not videos:
        print(f"[step04_encode_webm] No matching WebM masters found in {src_dir}")
        return 1

    tasks = [(v, out_dir, crf, loop_blend, force) for v in videos]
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
    parser = argparse.ArgumentParser(description="Step 04: Encode 540x540 VP9+Alpha playback WebMs.")
    parser.add_argument("--src", type=Path, default=STEP03_DIR)
    parser.add_argument("--out", type=Path, default=STEP04_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--crf", type=int, default=DEFAULT_CRF)
    parser.add_argument("--loop-blend", type=int, default=0, help="Crossfade last N frames into first N frames.")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(args.src, args.out, args.only, args.crf, args.loop_blend, args.force, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
