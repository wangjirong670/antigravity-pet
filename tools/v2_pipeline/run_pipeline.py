"""Single CLI entry point for Antigravity Pet v2 green-screen -> 540p VP9 WebM pipeline."""

from __future__ import annotations

import argparse
import sys

import check_alpha
import step02_chroma
import step02_import_mov
import step03_normalize
import step04_encode_webm
from common import DEFAULT_WORKERS


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run v2 asset pipeline: step02 -> manual_mov override -> step03 -> step04 -> check_alpha."
    )
    parser.add_argument("--only", action="append", help="Process only matching clip stem(s) (repeatable).")
    parser.add_argument("--crf", type=int, default=step04_encode_webm.DEFAULT_CRF, help="Step 04 VP9 CRF (default 32).")
    parser.add_argument("--size", type=int, default=step04_encode_webm.DEFAULT_SIZE, help="Step 04 square resolution (default 720).")
    parser.add_argument("--loop-blend", type=int, default=0, help="Step 04 loop crossfade frame count (default 0).")
    parser.add_argument("--outline-px", type=float, default=step04_encode_webm.DEFAULT_OUTLINE_PX, help="Step 04 outer outline width at 1080p (default 2.5).")
    parser.add_argument("--outline-color", default=step04_encode_webm.DEFAULT_OUTLINE_COLOR, help="Step 04 outer outline hex color (default #1e1828).")
    parser.add_argument("--choke-low", type=int, default=step04_encode_webm.DEFAULT_CHOKE_LOW, help="Step 04 weak fringe choke threshold (default 40).")
    parser.add_argument("--force", action="store_true", help="Force re-encoding all selected steps.")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS, help="Parallel worker count.")
    args = parser.parse_args()

    rc = step02_chroma.run(only=args.only, force=args.force, workers=args.workers)
    if rc != 0:
        return rc

    rc = step02_import_mov.run(only=args.only, force=args.force, workers=args.workers)
    if rc != 0:
        return rc

    rc = step03_normalize.run(only=args.only, force=args.force, workers=args.workers)
    if rc != 0:
        return rc

    rc = step04_encode_webm.run(
        only=args.only,
        crf=args.crf,
        size=args.size,
        loop_blend=args.loop_blend,
        outline_px=args.outline_px,
        outline_color=args.outline_color,
        choke_low=args.choke_low,
        force=args.force,
        workers=args.workers,
    )
    if rc != 0:
        return rc

    return check_alpha.run(only=args.only)


if __name__ == "__main__":
    raise SystemExit(main())
