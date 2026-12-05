"""Deploy processed v2 step04 VP9+Alpha WebMs into character/animations/ and sync manifest.json.

Keeps unreplaced legacy .webp clips intact so the desktop pet stays 100% functional during rollout.
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from common import REPO_ROOT, STEP04_DIR, probe_video

ANIMATIONS_DIR = REPO_ROOT / "character" / "animations"
MANIFEST_PATH = ANIMATIONS_DIR / "manifest.json"

# Mapping: step04 v2 filename stem -> runtime AnimationId in manifest.json
V2_CLIP_MAP: dict[str, tuple[str, str]] = {
    "01_idle__stand_loop": (
        "01_idle__stand_loop",
        "v2 纯Q待机循环：正面自然呼吸、轻晃与眨眼微笑",
    ),
    "02_thinking__chin_pose": (
        "05_action__think_pose",
        "v2 纯Q思考：托下巴歪头思考、眨眼后恢复站立",
    ),
    "03_waiting__wave_friendly": (
        "06_emote__wave_friendly",
        "v2 纯Q招手：友好抬手挥手微笑后恢复站立",
    ),
    "04_celebrate__cheer_jump": (
        "06_emote__cheer_jump",
        "v2 纯Q欢呼：双臂高举欢呼轻跳落地恢复站立",
    ),
    "05_error__flustered_sigh": (
        "06_emote__cry_calm",
        "v2 纯Q报错：慌乱摆手轻叹气后平复恢复站立",
    ),
    "06_petted__shy_happy": (
        "06_emote__tease_giggle_heart",
        "v2 纯Q害羞开心：脸红害羞微笑轻晃后恢复站立",
    ),
    "07_poked__startled_look": (
        "05_action__discover_point",
        "v2 纯Q受惊：被戳轻跳睁大眼张望后恢复站立",
    ),
    "08_angry__pout_stomp": (
        "06_emote__angry_pout_stomp",
        "v2 纯Q生气跺脚：正面鼓腮叉腰交替跺脚后恢复站立",
    ),
    "11_searching__look_around": (
        "05_action__inspect_magnifying_glass",
        "v2 纯Q查探：抬手搭眉梢左右好奇张望搜寻后恢复站立",
    ),
    "12_running__status_check": (
        "05_action__check_tablet",
        "v2 纯Q运行核查：专注盯前方轻快虚空点按、满意点头小握拳后恢复站立",
    ),
    "13_waiting_sad__call_droop": (
        "06_emote__call_then_sad",
        "v2 纯Q呼唤失落：期待招手呼唤后耷拉猫耳委屈低头、再振作微笑恢复站立",
    ),
    "14_coding__01_enter": (
        "02_coding__01_enter_from_stand",
        "v2 纯Q敲代码入场：精神抖擞双手握拳加油打气进入专注干活态",
    ),
    "15_coding__02_loop": (
        "02_coding__02_loop",
        "v2 纯Q敲代码循环：微前倾双手胸前欢快快速敲字、轻晃脑袋与猫尾",
    ),
    "16_coding__03_exit": (
        "02_coding__03_exit_to_stand",
        "v2 纯Q敲代码收工：抬手轻擦额头松一口气、满意微笑恢复站立",
    ),
    "17_reading__01_enter": (
        "03_reading__01_enter_from_stand",
        "v2 纯Q阅读入场：好奇微前倾双手轻合胸前进入专注研读态",
    ),
    "18_reading__02_loop": (
        "03_reading__02_loop",
        "v2 纯Q阅读循环：专注左右扫读文档、若有所思轻点头与柔和眨眼",
    ),
    "19_reading__03_exit": (
        "03_reading__03_exit_to_stand",
        "v2 纯Q阅读恍然大悟：眼前一亮开心轻拍小手点头、微笑恢复站立",
    ),
    "20_sleep__01_enter": (
        "04_sleep__01_enter_from_stand",
        "v2 纯Q入睡：犯困揉眼小打哈欠后闭眼低头站立打瞌睡（末帧静帧保持）",
    ),
    "21_sleep__02_exit": (
        "04_sleep__02_exit_to_stand",
        "v2 纯Q醒来：从闭眼打瞌睡睁眼高举双臂伸大懒腰、微笑恢复站立",
    ),
}


def deploy(src_dir: Path = STEP04_DIR, remove_replaced_webp: bool = True) -> int:
    if not MANIFEST_PATH.exists():
        print(f"[deploy_to_app] Manifest not found: {MANIFEST_PATH}")
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    by_name = {entry["name"]: entry for entry in manifest.get("animations", [])}

    deployed = 0
    freed_bytes = 0
    added_bytes = 0

    for src_stem, (target_id, desc) in V2_CLIP_MAP.items():
        src_file = src_dir / f"{src_stem}.webm"
        if not src_file.exists():
            print(f"[deploy_to_app] SKIP missing {src_file.name}")
            continue
        entry = by_name.get(target_id)
        if entry is None:
            print(f"[deploy_to_app] WARN AnimationId not in manifest: {target_id}")
            continue

        dst_file = ANIMATIONS_DIR / f"{target_id}.webm"
        shutil.copy2(src_file, dst_file)
        size_bytes = dst_file.stat().st_size
        added_bytes += size_bytes

        old_webp = ANIMATIONS_DIR / f"{target_id}.webp"
        if remove_replaced_webp and old_webp.exists():
            freed_bytes += old_webp.stat().st_size
            old_webp.unlink()

        w, h, fps, duration = probe_video(dst_file)
        fps_int = int(round(fps)) if fps > 0 else 24
        dur_rounded = round(duration, 2) if duration > 0 else round(entry.get("duration_sec", 5.0), 2)
        frames = int(round(dur_rounded * fps_int))

        # step03_normalize places feet at 1005/1080 and standing height at 900/1080 on square canvas
        feet_y = round(h * (1005.0 / 1080.0), 1)
        char_h = int(round(h * (900.0 / 1080.0)))
        top_y = max(0, int(round(feet_y - char_h)))
        bbox_w = int(round(w * 0.68))
        bbox_x = (w - bbox_w) // 2
        head_w = int(round(w * 0.56))
        head_h = int(round(char_h * 0.46))
        head_x = (w - head_w) // 2

        entry["file"] = dst_file.name
        entry["desc"] = desc
        entry["fps"] = fps_int
        entry["frames"] = frames
        entry["duration_sec"] = dur_rounded
        entry["canvas_size"] = [w, h]
        entry["anchor_center_x"] = round(w * 0.5, 1)
        entry["anchor_foot_y_stand"] = feet_y
        entry["anchor_foot_y_sit"] = feet_y
        entry["bbox"] = {"x": bbox_x, "y": top_y, "width": bbox_w, "height": char_h}
        entry["headBox"] = {"x": head_x, "y": top_y, "width": head_w, "height": head_h}
        entry["size_kb"] = round(size_bytes / 1024.0, 1)

        deployed += 1
        print(
            f"[deploy_to_app] {src_file.name} -> {dst_file.name} "
            f"({w}x{h} @ {fps_int}fps, {dur_rounded}s, {size_bytes / 1024:.1f} KB)"
        )

    # If all animations now share the same v2 square canvas, sync top-level canvas/anchor/preset
    all_anims = manifest.get("animations", [])
    if all_anims and all(str(a.get("file", "")).endswith(".webm") for a in all_anims):
        sizes = {tuple(a.get("canvas_size", [])) for a in all_anims}
        if len(sizes) == 1:
            cw, ch = next(iter(sizes))
            feet_y = round(ch * (1005.0 / 1080.0), 1)
            manifest["canvas"] = {"width": cw, "height": ch}
            manifest["anchor"] = {
                "centerX": round(cw * 0.5, 1),
                "footYStand": feet_y,
                "footYSit": feet_y,
            }
            manifest["preset"] = {
                "scale": 1.0,
                "fps": 24,
                "mode": "v2-greenscreen-vp9-webm",
            }

    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"[deploy_to_app] Done: {deployed} v2 WebMs deployed "
        f"(+{added_bytes / 1e6:.2f} MB, -{freed_bytes / 1e6:.2f} MB legacy WebPs removed)"
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Deploy v2 step04 WebMs into character/animations/.")
    parser.add_argument("--src", type=Path, default=STEP04_DIR)
    parser.add_argument("--keep-old-webp", action="store_true", help="Do not delete replaced legacy .webp files.")
    args = parser.parse_args()
    return deploy(args.src, remove_replaced_webp=not args.keep_old_webp)


if __name__ == "__main__":
    raise SystemExit(main())
