"""Verify VP9 WebM outputs retain real alpha channel and ALPHA_MODE=1 tag."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

from common import FFMPEG, FFPROBE, STEP04_DIR, filter_by_only, probe_video


def _has_alpha_mode_tag(path: Path) -> bool:
    """Check stream/packet tags via ffprobe for ALPHA_MODE=1."""
    cmd = [
        FFPROBE,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream_tags:format_tags",
        "-of",
        "json",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        return False
    data = json.loads(res.stdout)
    tags: dict[str, str] = {}
    for stream in data.get("streams", []):
        tags.update(stream.get("tags") or {})
    tags.update((data.get("format") or {}).get("tags") or {})
    # Case-insensitive check for ALPHA_MODE == "1"
    for k, v in tags.items():
        if k.upper() == "ALPHA_MODE" and str(v).strip() == "1":
            return True
    return False


def check_one(path: Path) -> bool:
    """Decode sampled frames with -c:v libvpx-vp9 before -i and verify alpha range + tag."""
    w, h, _, dur = probe_video(path)
    has_tag = _has_alpha_mode_tag(path)

    sample_times = [0.0]
    if dur > 1.2:
        sample_times.append(dur * 0.5)
    if dur > 0.5:
        sample_times.append(max(0.0, dur - 0.15))

    frame_bytes = w * h * 4
    a_mins: list[int] = []
    a_maxs: list[int] = []
    a_means: list[float] = []

    for ts in sample_times:
        cmd = [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-c:v",
            "libvpx-vp9",
            "-ss",
            f"{ts:.3f}",
            "-i",
            str(path),
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ]
        res = subprocess.run(cmd, capture_output=True)
        if res.returncode != 0 or len(res.stdout) < frame_bytes:
            print(f"  [FAIL] {path.name}: failed to decode frame at t={ts:.2f}s")
            return False
        rgba = np.frombuffer(res.stdout[:frame_bytes], np.uint8).reshape(h, w, 4)
        alpha = rgba[..., 3]
        a_mins.append(int(alpha.min()))
        a_maxs.append(int(alpha.max()))
        a_means.append(float(alpha.mean()))

    overall_min = min(a_mins)
    overall_max = max(a_maxs)
    overall_mean = sum(a_means) / len(a_means)
    alpha_ok = overall_min < 100 and overall_max > 200
    ok = alpha_ok and has_tag

    status = "OK" if ok else "FAIL"
    print(
        f"  [{status}] {path.name}: {w}x{h} {path.stat().st_size / 1e3:.1f}KB | "
        f"ALPHA_MODE=1:{has_tag} | alpha min={overall_min} max={overall_max} mean={overall_mean:.1f}",
        flush=True,
    )
    return ok


def run(
    targets: list[Path] | None = None,
    src_dir: Path = STEP04_DIR,
    only: list[str] | None = None,
) -> int:
    if targets:
        files = targets
    else:
        files = filter_by_only(sorted(src_dir.glob("*.webm")), only)

    if not files:
        print(f"[check_alpha] No WebM files found to check in {src_dir}")
        return 1

    failed = sum(1 for f in files if not check_one(f))
    passed = len(files) - failed
    print(f"[check_alpha] {passed}/{len(files)} alpha checks passed.")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify VP9+Alpha WebM files.")
    parser.add_argument("files", nargs="*", type=Path, help="Optional explicit .webm files.")
    parser.add_argument("--src", type=Path, default=STEP04_DIR)
    parser.add_argument("--only", action="append", help="Filter by clip stem(s).")
    args = parser.parse_args()
    return run(args.files or None, args.src, args.only)


if __name__ == "__main__":
    raise SystemExit(main())
