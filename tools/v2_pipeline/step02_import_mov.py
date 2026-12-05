"""Step 02 override: import hand-keyed RGBA / ProRes 4444 .mov files into step02/."""

from __future__ import annotations

import argparse
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from common import (
    DEFAULT_WORKERS,
    FFMPEG,
    MANUAL_MOV_DIR,
    STEP02_DIR,
    filter_by_only,
    is_valid_webm,
)

CRF = 32


def convert_video(src: Path, dst: Path) -> None:
    """Transcode alpha-bearing .mov to transparent VP9 WebM (preserving resolution)."""
    cmd = [
        FFMPEG,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src),
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-b:v",
        "0",
        "-crf",
        str(CRF),
        "-auto-alt-ref",
        "0",
        "-row-mt",
        "1",
        "-an",
        str(dst),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"step02_import_mov failed for {src.name}: {res.stderr.strip()}")


def _process_one(args: tuple[Path, Path, bool]) -> tuple[str, str]:
    src, out_dir, force = args
    dst = out_dir / f"{src.stem}.webm"
    if is_valid_webm(dst, src, min_size=20_000, force=force):
        return src.name, "SKIP"
    convert_video(src, dst)
    return src.name, f"OK ({dst.stat().st_size / 1e6:.2f}MB)"


def run(
    src_dir: Path = MANUAL_MOV_DIR,
    out_dir: Path = STEP02_DIR,
    only: list[str] | None = None,
    force: bool = False,
    workers: int = DEFAULT_WORKERS,
) -> int:
    if not src_dir.exists():
        print(f"[step02_import_mov] Directory not present ({src_dir}); skipping.")
        return 0
    movs = filter_by_only(
        sorted(p for p in src_dir.iterdir() if p.is_file() and p.suffix.lower() == ".mov"),
        only,
    )
    if not movs:
        print(f"[step02_import_mov] No matching MOV files in {src_dir}; skipping.")
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    tasks = [(m, out_dir, force) for m in movs]
    total = len(tasks)
    max_workers = min(workers, total)
    with ProcessPoolExecutor(max_workers=max_workers) as ex:
        for idx, (name, status) in enumerate(ex.map(_process_one, tasks), start=1):
            print(f"[step02_import_mov] [{idx}/{total}] {name} -> {status}", flush=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Step 02 override: import manual alpha MOVs.")
    parser.add_argument("--src", type=Path, default=MANUAL_MOV_DIR)
    parser.add_argument("--out", type=Path, default=STEP02_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(args.src, args.out, args.only, args.force, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
