"""Shared constants and helpers for the Antigravity Pet v2 WebM asset pipeline."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
RAW_MP4_DIR = REPO_ROOT / "character" / "v2_raw_mp4"
WORK_DIR = REPO_ROOT / "character" / "v2_work"
MANUAL_MOV_DIR = WORK_DIR / "manual_mov"
STEP02_DIR = WORK_DIR / "step02"
STEP03_DIR = WORK_DIR / "step03"
STEP04_DIR = WORK_DIR / "step04"

FFMPEG = "ffmpeg"
FFPROBE = "ffprobe"
DEFAULT_WORKERS = 4
DEFAULT_FPS = 24


def read_exact(stream, n: int) -> bytes:
    """Read exactly n bytes from a binary stream unless EOF is reached."""
    chunks: list[bytes] = []
    remaining = n
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def probe_video(path: Path) -> tuple[int, int, float, float]:
    """Return (width, height, fps, duration) for the first video stream."""
    cmd = [
        FFPROBE,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,r_frame_rate,duration:format=duration",
        "-of",
        "json",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed for {path.name}: {res.stderr.strip()}")
    data = json.loads(res.stdout)
    streams = data.get("streams") or []
    if not streams:
        raise RuntimeError(f"No video stream found in {path.name}")
    s = streams[0]
    w = int(s["width"])
    h = int(s["height"])
    rate_str = s.get("r_frame_rate", "24/1")
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        fps = float(num) / float(den) if float(den) else float(DEFAULT_FPS)
    else:
        fps = float(rate_str)
    dur_raw = s.get("duration") or (data.get("format") or {}).get("duration") or 0.0
    return w, h, fps, float(dur_raw)


def is_valid_webm(dst: Path, src: Path, min_size: int = 20_000, force: bool = False) -> bool:
    """Resumable skip check: exists, large enough, newer than src, and readable by ffprobe."""
    if force:
        return False
    if not dst.exists() or dst.stat().st_size <= min_size:
        return False
    if dst.stat().st_mtime < src.stat().st_mtime:
        return False
    res = subprocess.run(
        [
            FFPROBE,
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name",
            "-of",
            "csv=p=0",
            str(dst),
        ],
        capture_output=True,
    )
    return bool(res.stdout.strip())


def filter_by_only(paths: list[Path], only: list[str] | None) -> list[Path]:
    """Filter candidate files by clip stem (or filename) if --only is provided."""
    if not only:
        return paths
    targets = set()
    for item in only:
        for part in item.split(","):
            name = part.strip()
            if name:
                targets.add(Path(name).stem)
    return [p for p in paths if p.stem in targets]
