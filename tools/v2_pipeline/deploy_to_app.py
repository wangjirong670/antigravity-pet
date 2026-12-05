"""Deploy processed v2 step04 VP9+Alpha WebMs into character/animations/ and generate manifest.json.

All 19 clips use clean, visually accurate v2 names (only sleep_enter -> sleep_exit is a chained pair).
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import TypedDict

from common import REPO_ROOT, STEP04_DIR, probe_video

ANIMATIONS_DIR = REPO_ROOT / "character" / "animations"
MANIFEST_PATH = ANIMATIONS_DIR / "manifest.json"


class ClipSpec(TypedDict):
    src_stem: str
    name: str
    group: str
    chain: str | None
    chain_order: int | None
    role: str
    loop: bool
    hold_last_frame: bool
    prev_states: list[str]
    next_states: list[str]
    desc: str


CLIP_SPECS: list[ClipSpec] = [
    {
        "src_stem": "01_idle__stand_loop",
        "name": "01_idle__stand_loop",
        "group": "idle",
        "chain": "core_idle",
        "chain_order": 1,
        "role": "loop",
        "loop": True,
        "hold_last_frame": False,
        "prev_states": ["any_stand_end"],
        "next_states": ["02_sleep__01_doze_off", "03_action__*", "04_emote__*"],
        "desc": "乖巧站立待机：正面自然呼吸、轻晃摆尾与柔和眨眼微笑",
    },
    {
        "src_stem": "20_sleep__01_enter",
        "name": "02_sleep__01_doze_off",
        "group": "sleep",
        "chain": "sleep_cycle",
        "chain_order": 1,
        "role": "enter_transition",
        "loop": False,
        "hold_last_frame": True,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["02_sleep__02_wake_stretch"],
        "desc": "揉眼犯困入睡：抬手揉眼犯困后闭眼低头站立打瞌睡（末帧静帧保持）",
    },
    {
        "src_stem": "21_sleep__02_exit",
        "name": "02_sleep__02_wake_stretch",
        "group": "sleep",
        "chain": "sleep_cycle",
        "chain_order": 2,
        "role": "exit_transition",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["02_sleep__01_doze_off"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "醒来伸大懒腰：从闭眼打瞌睡睁眼高举双臂伸大懒腰后恢复站立",
    },
    {
        "src_stem": "02_thinking__chin_pose",
        "name": "03_action__armfold_think",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "抱臂歪头思索：双手抱臂胸前歪头眯眼思考后微笑回正",
    },
    {
        "src_stem": "11_searching__look_around",
        "name": "03_action__visor_search",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "搭手远眺张望：抬手搭眉梢好奇左右张望搜寻后回正",
    },
    {
        "src_stem": "12_running__status_check",
        "name": "03_action__confirm_cheer",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "点头确认加油：竖指点头确认后双拳举胸前开心打气回正",
    },
    {
        "src_stem": "14_coding__01_enter",
        "name": "03_action__excited_pump",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "元气惊喜加油：双拳举胸前张嘴大笑、猫耳旁冒出金色兴奋闪线后回正",
    },
    {
        "src_stem": "15_coding__02_loop",
        "name": "03_action__cat_knead",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "小猫踩奶：两只小爪抬在胸前交替轻抓轻拍卖萌后微笑回正",
    },
    {
        "src_stem": "16_coding__03_exit",
        "name": "03_action__wipe_brow",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "擦汗松口气：抬手擦额头眯眼微笑松一口气后回正",
    },
    {
        "src_stem": "17_reading__01_enter",
        "name": "03_action__curious_tilt",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "抱胸歪头好奇：双手合抱胸前、小脑袋歪向一边亮晶晶盯着看后回正",
    },
    {
        "src_stem": "18_reading__02_loop",
        "name": "03_action__sneaky_peek",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "乖巧偷偷瞄：双手乖巧叠放腹前、眼珠左右偷瞄尾巴轻甩后回正",
    },
    {
        "src_stem": "19_reading__03_exit",
        "name": "03_action__sparkle_clap",
        "group": "action",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "两眼放光鼓掌：头周炸出金色星星惊喜拍手鼓掌点头后回正",
    },
    {
        "src_stem": "03_waiting__wave_friendly",
        "name": "04_emote__wave_hello",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "挥手打招呼：抬手微笑挥手友好打招呼后回正",
    },
    {
        "src_stem": "04_celebrate__cheer_jump",
        "name": "04_emote__cheer_jump",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "欢呼雀跃：高举双拳原地跳起欢呼大笑、落地微笑回正",
    },
    {
        "src_stem": "06_petted__shy_happy",
        "name": "04_emote__shy_sway",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "害羞开心撒娇：双手捧胸弯眼眯笑左右轻晃撒娇后回正",
    },
    {
        "src_stem": "07_poked__startled_look",
        "name": "04_emote__startled_jump",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "吓一跳回神：轻震微跳呆毛竖起吃惊回神后微笑回正",
    },
    {
        "src_stem": "08_angry__pout_stomp",
        "name": "04_emote__pout_stomp",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "叉腰鼓腮跺脚：正面叉腰鼓腮帮嘟嘴生气跺脚后松手回正",
    },
    {
        "src_stem": "05_error__flustered_sigh",
        "name": "04_emote__flustered_sigh",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "慌张捂脸叹气：双手捂脸惊慌随后闭眼轻叹平复回正",
    },
    {
        "src_stem": "13_waiting_sad__call_droop",
        "name": "04_emote__call_then_droop",
        "group": "emote",
        "chain": None,
        "chain_order": None,
        "role": "oneshot_stand",
        "loop": False,
        "hold_last_frame": False,
        "prev_states": ["01_idle__stand_loop"],
        "next_states": ["01_idle__stand_loop"],
        "desc": "招手落空委屈：先期待招手呼唤、无人应答后耷拉猫耳委屈低头再回正",
    },
]


def deploy(src_dir: Path = STEP04_DIR) -> int:
    ANIMATIONS_DIR.mkdir(parents=True, exist_ok=True)
    expected_files = {f"{spec['name']}.webm" for spec in CLIP_SPECS}

    # Remove stale legacy .webp or old-named .webm files
    removed = 0
    for existing in list(ANIMATIONS_DIR.iterdir()):
        if not existing.is_file():
            continue
        if existing.name == "manifest.json":
            continue
        if existing.suffix.lower() in {".webm", ".webp"} and existing.name not in expected_files:
            existing.unlink()
            removed += 1

    entries: list[dict[str, object]] = []
    total_bytes = 0
    canvas_w = 720
    canvas_h = 720

    for spec in CLIP_SPECS:
        src_file = src_dir / f"{spec['src_stem']}.webm"
        if not src_file.exists():
            print(f"[deploy_to_app] ERROR missing source clip: {src_file}")
            return 1

        dst_file = ANIMATIONS_DIR / f"{spec['name']}.webm"
        shutil.copy2(src_file, dst_file)
        size_bytes = dst_file.stat().st_size
        total_bytes += size_bytes

        w, h, fps, duration = probe_video(dst_file)
        canvas_w, canvas_h = w, h
        fps_int = int(round(fps)) if fps > 0 else 24
        dur_rounded = round(duration, 2) if duration > 0 else 5.0
        frames = int(round(dur_rounded * fps_int))

        feet_y = round(h * (1005.0 / 1080.0), 1)
        char_h = int(round(h * (900.0 / 1080.0)))
        top_y = max(0, int(round(feet_y - char_h)))
        bbox_w = int(round(w * 0.68))
        bbox_x = (w - bbox_w) // 2
        head_w = int(round(w * 0.56))
        head_h = int(round(char_h * 0.46))
        head_x = (w - head_w) // 2

        entries.append(
            {
                "name": spec["name"],
                "file": dst_file.name,
                "group": spec["group"],
                "chain": spec["chain"],
                "chain_order": spec["chain_order"],
                "role": spec["role"],
                "loop": spec["loop"],
                "hold_last_frame": spec["hold_last_frame"],
                "prev_states": spec["prev_states"],
                "next_states": spec["next_states"],
                "desc": spec["desc"],
                "fps": fps_int,
                "frames": frames,
                "duration_sec": dur_rounded,
                "canvas_size": [w, h],
                "anchor_center_x": round(w * 0.5, 1),
                "anchor_foot_y_stand": feet_y,
                "anchor_foot_y_sit": feet_y,
                "bbox": {"x": bbox_x, "y": top_y, "width": bbox_w, "height": char_h},
                "headBox": {"x": head_x, "y": top_y, "width": head_w, "height": head_h},
                "size_kb": round(size_bytes / 1024.0, 1),
            }
        )
        print(
            f"[deploy_to_app] {src_file.name} -> {dst_file.name} "
            f"({w}x{h} @ {fps_int}fps, {dur_rounded}s, {size_bytes / 1024:.1f} KB)"
        )

    feet_y_top = round(canvas_h * (1005.0 / 1080.0), 1)
    manifest = {
        "schema_version": "2.0",
        "preset": {
            "scale": 1.0,
            "fps": 24,
            "mode": "v2-greenscreen-vp9-webm",
        },
        "canvas": {"width": canvas_w, "height": canvas_h},
        "anchor": {
            "centerX": round(canvas_w * 0.5, 1),
            "footYStand": feet_y_top,
            "footYSit": feet_y_top,
        },
        "chains": {
            "sleep_cycle": [
                "02_sleep__01_doze_off",
                "02_sleep__02_wake_stretch",
            ]
        },
        "animations": entries,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"[deploy_to_app] Done: {len(entries)} v2 WebMs deployed "
        f"({total_bytes / 1e6:.2f} MB total, removed {removed} stale file(s))"
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Deploy renamed v2 step04 WebMs into character/animations/.")
    parser.add_argument("--src", type=Path, default=STEP04_DIR)
    args = parser.parse_args()
    return deploy(args.src)


if __name__ == "__main__":
    raise SystemExit(main())
