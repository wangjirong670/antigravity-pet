"""Step 03: Normalize character scale, horizontal X-median center, and feet alignment onto 1080x1080 master canvas."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from common import (
    DEFAULT_FPS,
    DEFAULT_WORKERS,
    FFMPEG,
    STEP02_DIR,
    STEP03_DIR,
    filter_by_only,
    is_valid_webm,
    probe_video,
    read_exact,
)

# 1080x1080 square master -> 2x downsample in step04 produces 540x540 (440-480px character height)
CANVAS_W = 1080
CANVAS_H = 1080
TARGET_HEIGHT = 900  # -> 450px at 540p
FEET_Y = 1005        # 75px bottom margin, 105px headroom above standing pose
HEAD_FRAMES = 5
TAIL_SEEK = -0.25

_BBOX_RE = re.compile(r"x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)")


def scan_bbox(video: Path) -> list[tuple[int, int, int, int]]:
    """Scan full-clip non-transparent content bounding boxes via alphaextract,bbox."""
    cmd = [
        FFMPEG,
        "-hide_banner",
        "-loglevel",
        "info",
        "-c:v",
        "libvpx-vp9",
        "-i",
        str(video),
        "-vf",
        "alphaextract,bbox",
        "-f",
        "null",
        "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"scan_bbox failed for {video.name}: {res.stderr.strip()}")
    return [tuple(int(g) for g in m.groups()) for m in _BBOX_RE.finditer(res.stderr)]


def read_alpha_frames(
    video: Path,
    width: int,
    height: int,
    seek: float | None = None,
    frames: int | None = None,
) -> list[np.ndarray]:
    """Decode specified frames (with -c:v libvpx-vp9 before -i) and return alpha planes."""
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-c:v", "libvpx-vp9"]
    if seek is not None:
        cmd += ["-sseof", str(seek)]
    cmd += ["-i", str(video)]
    if frames is not None:
        cmd += ["-frames:v", str(frames)]
    cmd += ["-f", "rawvideo", "-pix_fmt", "rgba", "-"]

    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    assert p.stdout is not None
    frame_size = width * height * 4
    out: list[np.ndarray] = []
    try:
        while True:
            buf = read_exact(p.stdout, frame_size)
            if len(buf) < frame_size:
                break
            out.append(np.frombuffer(buf, np.uint8).reshape(height, width, 4)[..., 3].copy())
    finally:
        p.stdout.close()
    rc = p.wait()
    if rc != 0:
        raise RuntimeError(f"read_alpha_frames failed (rc={rc}) for {video.name}")
    return out


def measure_standing(video: Path, width: int, height: int) -> dict[str, float]:
    """Measure standing pose from first and last HEAD_FRAMES using alpha X-median."""
    alphas = read_alpha_frames(video, width, height, frames=HEAD_FRAMES) + read_alpha_frames(
        video, width, height, seek=TAIL_SEEK, frames=HEAD_FRAMES
    )
    med_xs: list[float] = []
    heights: list[int] = []
    max_ys: list[int] = []

    for a in alphas:
        ys, xs = np.where(a > 10)
        if len(xs) == 0:
            continue
        med_xs.append(float(np.median(xs)))
        heights.append(int(ys.max() - ys.min() + 1))
        max_ys.append(int(ys.max()))

    if not med_xs:
        raise RuntimeError(f"No opaque pixels found in {video.name}")

    return {
        "height": sum(heights) / len(heights),
        "max_y": sum(max_ys) / len(max_ys),
        "center_x": sum(med_xs) / len(med_xs),
    }


def measure_content_union(video: Path) -> tuple[int, int, int, int]:
    """Compute full-clip content union bbox (x1, y1, x2, y2)."""
    boxes = scan_bbox(video)
    if not boxes:
        raise RuntimeError(f"No opaque pixels found in {video.name}")
    return (
        min(b[0] for b in boxes),
        min(b[2] for b in boxes),
        max(b[1] for b in boxes),
        max(b[3] for b in boxes),
    )


def build_filter(
    src_w: int,
    src_h: int,
    fps: float,
    scale: float,
    standing: dict[str, float],
) -> tuple[str, float, float]:
    """Build ffmpeg filter_complex for scaling and overlaying onto transparent square master."""
    scaled_w = max(2, int(round(src_w * scale)) // 2 * 2)
    scaled_h = max(2, int(round(src_h * scale)) // 2 * 2)
    overlay_x = CANVAS_W / 2.0 - standing["center_x"] * scale
    overlay_y = FEET_Y - standing["max_y"] * scale
    fc = (
        f"color=c=black@0:s={CANVAS_W}x{CANVAS_H}:r={fps:.6g}[bg];"
        f"[0:v]scale={scaled_w}:{scaled_h},format=yuva420p[sc];"
        f"[bg][sc]overlay={overlay_x:.1f}:{overlay_y:.1f}:shortest=1,format=yuva420p[v]"
    )
    return fc, overlay_x, overlay_y


def convert_video(src: Path, dst: Path, filter_complex: str) -> None:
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
        "-filter_complex",
        filter_complex,
        "-map",
        "[v]",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-crf",
        "12",
        "-b:v",
        "0",
        "-auto-alt-ref",
        "0",
        "-deadline",
        "good",
        "-cpu-used",
        "4",
        "-row-mt",
        "1",
        "-an",
        str(dst),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"step03_normalize failed for {src.name}: {res.stderr.strip()}")


def _process_one(args: tuple[Path, Path, bool]) -> tuple[dict, bool]:
    src, out_dir, force = args
    dst = out_dir / src.name
    skip = is_valid_webm(dst, src, min_size=50_000, force=force)

    src_w, src_h, fps, _ = probe_video(src)
    if fps <= 0:
        fps = float(DEFAULT_FPS)
    standing = measure_standing(src, src_w, src_h)
    union = measure_content_union(src)
    scale = TARGET_HEIGHT / standing["height"]
    fc, ox, oy = build_filter(src_w, src_h, fps, scale, standing)

    # Check if full-clip union bbox fits inside master canvas after transform
    mapped_x1 = ox + union[0] * scale
    mapped_y1 = oy + union[1] * scale
    mapped_x2 = ox + union[2] * scale
    mapped_y2 = oy + union[3] * scale
    clipped = mapped_x1 < 0 or mapped_y1 < 0 or mapped_x2 >= CANVAS_W or mapped_y2 >= CANVAS_H

    if not skip:
        convert_video(src, dst, fc)

    entry = {
        "file": src.name,
        "src_size": f"{src_w}x{src_h}",
        "standing": {k: round(v, 1) for k, v in standing.items()},
        "content_union_src": {"x1": union[0], "y1": union[1], "x2": union[2], "y2": union[3]},
        "content_union_canvas": {
            "x1": round(mapped_x1, 1),
            "y1": round(mapped_y1, 1),
            "x2": round(mapped_x2, 1),
            "y2": round(mapped_y2, 1),
        },
        "clipped": clipped,
        "scale": round(scale, 6),
    }
    return entry, skip


def _merge_params(params_path: Path, new_entries: list[dict]) -> dict:
    existing: dict[str, dict] = {}
    if params_path.exists():
        try:
            old = json.loads(params_path.read_text(encoding="utf-8"))
            for item in old.get("videos", []):
                if "file" in item:
                    existing[item["file"]] = item
        except (json.JSONDecodeError, OSError):
            pass
    for item in new_entries:
        existing[item["file"]] = item
    return {
        "canvas": f"{CANVAS_W}x{CANVAS_H}",
        "target_height": TARGET_HEIGHT,
        "feet_y": FEET_Y,
        "videos": [existing[k] for k in sorted(existing)],
    }


def run(
    src_dir: Path = STEP02_DIR,
    out_dir: Path = STEP03_DIR,
    only: list[str] | None = None,
    force: bool = False,
    workers: int = DEFAULT_WORKERS,
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    videos = filter_by_only(sorted(src_dir.glob("*.webm")), only)
    if not videos:
        print(f"[step03_normalize] No matching WebM files found in {src_dir}")
        return 1

    tasks = [(v, out_dir, force) for v in videos]
    total = len(tasks)
    max_workers = min(workers, total)
    entries: list[dict] = []
    with ProcessPoolExecutor(max_workers=max_workers) as ex:
        for idx, (entry, skip) in enumerate(ex.map(_process_one, tasks), start=1):
            entries.append(entry)
            status = "SKIP" if skip else "OK"
            clip_warn = " [WARN: CLIPPED]" if entry["clipped"] else ""
            print(
                f"[step03_normalize] [{idx}/{total}] {entry['file']} -> {status} "
                f"(scale={entry['scale']}, union={entry['content_union_canvas']}){clip_warn}",
                flush=True,
            )

    params_path = out_dir / "params.json"
    payload = _merge_params(params_path, entries)
    params_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Step 03: Normalize scale and alignment onto 1080x1080 master.")
    parser.add_argument("--src", type=Path, default=STEP02_DIR)
    parser.add_argument("--out", type=Path, default=STEP03_DIR)
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s).")
    parser.add_argument("--force", action="store_true", help="Re-encode even if valid output exists.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    return run(args.src, args.out, args.only, args.force, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
