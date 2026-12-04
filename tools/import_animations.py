#!/usr/bin/env python3
"""Import, clean residual white-matte cavities, and optionally rescale/re-encode
the 19 chibi animated WebP assets from the read-only ComfyUI final_pet_pack
directory into character/animations/.

Default preset: native 720x938 @ 24fps with automatic enclosed white-hole cleanup
(removes leftover neutral-white cavities inside hair/ribbon/arm/leg/stool gaps
while protecting lavender-white socks, dress trim, eyes, chest star, book pages,
magnifying glass lens, and purple-white smoke).

Optional presets: --scale 0.75 / 0.5 and --fps 12 / 24, or --no-clean for raw copy.

NEVER modifies the source ComfyUI master directory.
NEVER splits multi-segment merged emotion clips.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import os
import struct
import sys
from pathlib import Path
from typing import Any

DEFAULT_SOURCE = Path(
    r"c:\Users\24402\Antigravity\ComfyUI\output_chibi_frames\_for_google_flow\final_pet_pack"
)
DEFAULT_OUT = Path(__file__).resolve().parent.parent / "character" / "animations"

HOLD_LAST_FRAME_CLIPS = {"04_sleep__01_enter_from_stand"}

# Verified seam-alignment transforms in native 720x938 space so multi-segment
# chains (coding_cycle / reading_cycle) align cleanly without scale/position pops.
# mode="constant": applied identically to every frame (preserves seamless loops).
# mode="fade_out": applied at frame 0 and smoothly eased to identity over fade_frac
#   of the clip so the final standing frame remains 100% locked to 01_idle__stand_loop.
CHAIN_ALIGN_TRANSFORMS: dict[str, dict[str, Any]] = {
    "02_coding__02_loop": {"mode": "constant", "scale": 0.905, "dx": -6.0, "dy": -24.0},
    "02_coding__03_exit_to_stand": {
        "mode": "fade_out",
        "scale": 0.990,
        "dx": -6.0,
        "dy": -8.0,
        "fade_frac": 0.45,
    },
    "03_reading__02_loop": {"mode": "constant", "scale": 1.0, "dx": -2.0, "dy": 2.0},
    "03_reading__03_exit_to_stand": {
        "mode": "fade_out",
        "scale": 1.0,
        "dx": 3.0,
        "dy": 2.0,
        "fade_frac": 0.45,
    },
}


def patch_webp_loop_count(data: bytes, loop_count: int) -> bytes:
    """Patch the 16-bit LE loop count inside the WebP ANIM chunk without re-encoding."""
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise ValueError("Not a valid RIFF/WEBP file")

    buf = bytearray(data)
    pos = 12
    end = len(buf)
    found_anim = False

    while pos + 8 <= end:
        fourcc = bytes(buf[pos : pos + 4])
        chunk_size = struct.unpack_from("<I", buf, pos + 4)[0]
        payload_start = pos + 8
        payload_end = payload_start + chunk_size
        if payload_end > end:
            break

        if fourcc == b"ANIM":
            if chunk_size < 6:
                raise ValueError(f"Malformed ANIM chunk (size={chunk_size})")
            struct.pack_into("<H", buf, payload_start + 4, loop_count)
            found_anim = True
            break

        pos = payload_end + (chunk_size & 1)

    if not found_anim:
        raise ValueError("Animated WebP is missing an ANIM chunk")

    return bytes(buf)


def clean_leftover_white_holes(rgba_arr: Any) -> tuple[Any, int]:
    """V2 cleanup:
    1) Remove enclosed neutral-white background cavities while strictly protecting pinkish/lavender
       chest fabric, collars, cuffs, socks, eyes, chest star, book pages, laptop, lens, and smoke
       (requires g_dip <= 0.25, dark surrounding border <= 102, and low nearby skin ratio).
    2) Global 2px inner-guided white-matte decontamination around ALL outer & cavity boundaries,
       stripping white anti-aliasing halos against dark outlines/hair while keeping genuine white
       surfaces (socks, cuffs, white smoke) untouched.
    """
    import numpy as np
    from scipy import ndimage

    out = rgba_arr.copy()
    r = out[:, :, 0].astype(np.float32)
    g = out[:, :, 1].astype(np.float32)
    b = out[:, :, 2].astype(np.float32)
    a = out[:, :, 3].astype(np.float32)

    cmin = np.minimum(np.minimum(r, g), b)
    cmax = np.maximum(np.maximum(r, g), b)
    chroma = cmax - cmin

    opaque = a > 20.0
    skin_mask = opaque & (r > 185.0) & (r > g + 8.0) & (g > b + 5.0) & (b > 110.0) & ((r - b) < 95.0)
    cand = opaque & (cmin >= 224.0) & (chroma <= 22.0)
    labeled, num = ndimage.label(cand)
    removed = np.zeros(a.shape, dtype=bool)

    if num > 0:
        areas = np.bincount(labeled.ravel())
        slices = ndimage.find_objects(labeled)
        for lbl in range(1, num + 1):
            area = int(areas[lbl])
            if area < 5:
                continue
            sl = slices[lbl - 1]
            if sl is None:
                continue
            y0 = max(0, sl[0].start - 14)
            y1 = min(a.shape[0], sl[0].stop + 14)
            x0 = max(0, sl[1].start - 14)
            x1 = min(a.shape[1], sl[1].stop + 14)

            m = labeled[y0:y1, x0:x1] == lbl
            sub_rgb = out[y0:y1, x0:x1, :3].astype(np.float32)
            sub_a = a[y0:y1, x0:x1]

            pix = sub_rgb[m]
            mrgb = pix.mean(axis=0)
            p75 = np.percentile(pix, 75, axis=0)
            p90 = np.percentile(pix, 90, axis=0)
            mch = float(mrgb.max() - mrgb.min())
            pch = float(p75.max() - p75.min())
            # Pure white matte has G >= min(R, B) (g_dip <= 0); pinkish/lavender white fabric has g_dip >= +0.8
            g_dip = float(min(mrgb[0], mrgb[2]) - mrgb[1])
            if g_dip > 0.25:
                continue

            dil = ndimage.binary_dilation(m, iterations=2) & (~m)
            border_opaque = dil & (sub_a > 20.0)
            if not np.any(border_opaque):
                continue
            bluma = float(sub_rgb[border_opaque].mean())
            if bluma > 102.0:
                continue

            # Guard facial highlights / tear gleams / neck clothing close to warm skin
            if area < 220:
                dil12 = ndimage.binary_dilation(m, iterations=12) & (~m) & (sub_a > 20.0)
                if np.any(dil12):
                    skin_ratio = float(np.sum(dil12 & skin_mask[y0:y1, x0:x1])) / float(np.sum(dil12))
                    if skin_ratio >= 0.12:
                        continue

            is_standard_hole = (
                p75.min() >= 244.0
                and p90.min() >= 248.0
                and mch <= 6.5
                and pch <= 6.0
                and bluma <= 102.0
            )
            is_narrow_dark_sliver = (
                area <= 320
                and p75.min() >= 238.0
                and p90.min() >= 243.5
                and mch <= 9.0
                and pch <= 8.5
                and bluma <= 100.0
            )
            if is_standard_hole or is_narrow_dark_sliver:
                removed[y0:y1, x0:x1] |= m

    removed_count = 0
    if np.any(removed):
        rim1 = (
            ndimage.binary_dilation(removed, iterations=1)
            & (~removed)
            & opaque
            & (cmin >= 230.0)
            & (chroma <= 18.0)
        )
        hole_bg = removed | rim1
        out[hole_bg, 3] = 0
        out[hole_bg, :3] = 0
        removed_count += int(np.sum(hole_bg))

    # Remove tiny isolated stray speck debris (<= 14px) detached from the character
    fg = out[:, :, 3] > 16
    lab_fg, num_fg = ndimage.label(fg)
    if num_fg > 1:
        fg_areas = np.bincount(lab_fg.ravel())
        tiny = np.where((fg_areas > 0) & (fg_areas <= 14))[0]
        if len(tiny) > 0:
            speck = np.isin(lab_fg, tiny)
            out[speck] = 0
            removed_count += int(np.sum(speck))

    # Global 2px inner-guided white-matte decontamination on ALL outer/cavity boundaries
    a2 = out[:, :, 3].astype(np.float32)
    bg = a2 < 12.0
    rim2 = ndimage.binary_dilation(bg, iterations=2) & (~bg)
    interior = (~rim2) & (a2 >= 235.0)
    if np.any(rim2) and np.any(interior):
        int_f = interior.astype(np.float32)
        int_cnt = ndimage.uniform_filter(int_f, size=7, mode="constant", cval=0.0)
        has_int = int_cnt > 1e-4

        rgb2 = out[:, :, :3].astype(np.float32)
        inner_rgb = np.zeros_like(rgb2)
        for ch in range(3):
            ch_sum = ndimage.uniform_filter(rgb2[:, :, ch] * int_f, size=7, mode="constant", cval=0.0)
            inner_rgb[:, :, ch] = np.where(has_int, ch_sum / np.maximum(int_cnt, 1e-4), rgb2[:, :, ch])

        inner_luma = 0.299 * inner_rgb[:, :, 0] + 0.587 * inner_rgb[:, :, 1] + 0.114 * inner_rgb[:, :, 2]
        cur_luma = 0.299 * rgb2[:, :, 0] + 0.587 * rgb2[:, :, 1] + 0.114 * rgb2[:, :, 2]
        cur_cmin = np.minimum(np.minimum(rgb2[:, :, 0], rgb2[:, :, 1]), rgb2[:, :, 2])
        cur_cmax = np.maximum(np.maximum(rgb2[:, :, 0], rgb2[:, :, 1]), rgb2[:, :, 2])
        cur_chroma = cur_cmax - cur_cmin

        # Case A: Outer 1-2px bright white crust sticking to dark interior (protects socks/cuffs/smoke with inner_luma >= 175)
        white_crust = (
            rim2
            & has_int
            & (inner_luma < 175.0)
            & (cur_cmin >= 180.0)
            & (cur_chroma <= 48.0)
            & (cur_luma > inner_luma + 35.0)
        )
        if np.any(white_crust):
            denom = np.maximum(252.0 - inner_luma[white_crust], 40.0)
            a_est = np.clip((252.0 - cur_luma[white_crust]) / denom, 0.0, 1.0)
            new_a = np.minimum(a2[white_crust], a_est * 255.0)
            out[white_crust, :3] = np.round(np.clip(inner_rgb[white_crust], 0.0, 255.0)).astype(np.uint8)
            out[white_crust, 3] = np.round(new_a).astype(np.uint8)
            removed_count += int(np.sum(new_a < 16.0))

        # Case B: Semi-transparent anti-aliased edge pixels mixed with white matte
        a3 = out[:, :, 3].astype(np.float32)
        semi_halo = (
            rim2
            & has_int
            & (a3 >= 8.0)
            & (a3 < 242.0)
            & (inner_luma < 195.0)
            & (cur_luma > inner_luma + 14.0)
            & (~white_crust)
        )
        if np.any(semi_halo):
            af = np.clip(a3[semi_halo] / 255.0, 0.08, 1.0)[:, None]
            obs = out[semi_halo, :3].astype(np.float32)
            unpre = np.clip((obs - (1.0 - af) * 255.0) / af, 0.0, 255.0)
            w_inner = np.clip(1.0 - af, 0.25, 0.85)
            clean_rgb = unpre * (1.0 - w_inner) + inner_rgb[semi_halo] * w_inner
            out[semi_halo, :3] = np.round(np.clip(clean_rgb, 0.0, 255.0)).astype(np.uint8)
            very_white_semi = cur_cmin[semi_halo] >= 200.0
            if np.any(very_white_semi):
                idx_s = np.where(semi_halo)
                ys_s, xs_s = idx_s[0][very_white_semi], idx_s[1][very_white_semi]
                out[ys_s, xs_s, 3] = np.round(out[ys_s, xs_s, 3] * 0.65).astype(np.uint8)

        out[out[:, :, 3] < 10] = 0

    return out, removed_count


def apply_similarity_transform(rgba_arr: Any, scale: float, dx: float, dy: float) -> Any:
    """Scale around canvas center and translate (dx, dy) using premultiplied alpha."""
    import numpy as np
    from PIL import Image

    if abs(scale - 1.0) < 1e-4 and abs(dx) < 1e-3 and abs(dy) < 1e-3:
        return rgba_arr

    h, w = rgba_arr.shape[:2]
    arr = rgba_arr.astype(np.float32)
    a = arr[:, :, 3:4] / 255.0
    pm = np.empty_like(arr)
    pm[:, :, :3] = arr[:, :, :3] * a
    pm[:, :, 3:4] = arr[:, :, 3:4]

    cx, cy = w * 0.5, h * 0.5
    inv_s = 1.0 / scale
    tx = cx - (cx + dx) * inv_s
    ty = cy - (cy + dy) * inv_s
    mat = (inv_s, 0.0, tx, 0.0, inv_s, ty)

    out_pm = np.zeros_like(pm)
    for ch in range(4):
        ch_im = Image.fromarray(pm[:, :, ch], mode="F")
        warped = ch_im.transform((w, h), Image.Transform.AFFINE, mat, resample=Image.Resampling.BICUBIC)
        out_pm[:, :, ch] = np.array(warped, dtype=np.float32)

    out_a = np.clip(out_pm[:, :, 3], 0.0, 255.0)
    safe_a = np.maximum(out_a / 255.0, 1e-4)[:, :, None]
    out_rgb = np.where(out_a[:, :, None] > 1.0, np.clip(out_pm[:, :, :3] / safe_a, 0.0, 255.0), 0.0)
    res = np.zeros_like(rgba_arr)
    res[:, :, :3] = np.round(out_rgb).astype(np.uint8)
    res[:, :, 3] = np.round(out_a).astype(np.uint8)
    res[res[:, :, 3] < 4] = 0
    return res


def sample_character_anchors(frames: list[Any]) -> dict[str, list[float] | None]:
    """Sample median RGB of 4 character-intrinsic palette zones (ink, dark navy, lavender hair, skin)."""
    import numpy as np

    stacked = np.concatenate(frames, axis=0)
    m = stacked[:, :, 3] >= 230
    rgb = stacked[m, :3].astype(np.float32)
    if len(rgb) == 0:
        return {"ink": None, "dark": None, "hair": None, "skin": None}

    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    ink_m = (r < 65) & (g < 65) & (b < 85) & ((r + g + b) > 30)
    dark_m = (b > r + 4) & (b > g + 8) & (r > 22) & (r < 95) & (b > 48) & (b < 145)
    hair_m = (b > g + 16) & (b > r + 4) & (b > 110) & (r > 65) & (r < 205) & (g < 195)
    skin_m = (r > 185) & (r > g + 8) & (g > b + 5) & (b > 120) & ((r - b) < 90) & (r < 252)

    def med(mask: Any) -> list[float] | None:
        if int(mask.sum()) <= 250:
            return None
        return [float(v) for v in np.median(rgb[mask], axis=0)]

    return {
        "ink": med(ink_m),
        "dark": med(dark_m),
        "hair": med(hair_m),
        "skin": med(skin_m),
    }


def build_color_lut(
    src_anchors: dict[str, list[float] | None],
    ref_anchors: dict[str, list[float] | None],
) -> tuple[Any, float]:
    """Build smooth per-channel 256-entry uint8 LUT aligning clip palette to idle reference."""
    import numpy as np

    diffs = []
    for k in ("dark", "hair", "skin"):
        sv = src_anchors.get(k)
        rv = ref_anchors.get(k)
        if sv is not None and rv is not None:
            diffs.append(float(np.linalg.norm(np.array(sv) - np.array(rv))))
    mean_err = float(np.mean(diffs)) if diffs else 0.0
    if mean_err < 1.8:
        return None, mean_err

    lut = np.zeros((3, 256), dtype=np.uint8)
    xs_grid = np.arange(256, dtype=np.float32)
    for ch in range(3):
        pts: list[tuple[float, float]] = [(0.0, 0.0), (255.0, 255.0)]
        for k in ("ink", "dark", "hair", "skin"):
            sv = src_anchors.get(k)
            rv = ref_anchors.get(k)
            if sv is not None and rv is not None:
                s_val = float(sv[ch])
                r_val = float(rv[ch])
                delta = float(np.clip(r_val - s_val, -18.0, 18.0))
                pts.append((s_val, float(np.clip(s_val + delta, 0.0, 255.0))))
        pts.sort(key=lambda p: p[0])
        merged: list[tuple[float, float]] = [pts[0]]
        for x, y in pts[1:]:
            if x - merged[-1][0] < 12.0:
                px, py = merged[-1]
                if px == 0.0:
                    merged[-1] = (0.0, 0.0)
                elif x == 255.0:
                    merged[-1] = (255.0, 255.0)
                else:
                    merged[-1] = ((px + x) * 0.5, (py + y) * 0.5)
            else:
                merged.append((x, y))
        mx = np.array([p[0] for p in merged], dtype=np.float32)
        my = np.array([p[1] for p in merged], dtype=np.float32)
        for i in range(1, len(my)):
            if my[i] < my[i - 1]:
                my[i] = my[i - 1]
        mapped = np.interp(xs_grid, mx, my)
        delta_curve = mapped - xs_grid
        kernel = np.ones(15, dtype=np.float32) / 15.0
        smooth_d = np.convolve(np.pad(delta_curve, 7, mode="edge"), kernel, mode="valid")
        smooth_d[0] = 0.0
        smooth_d[-1] = 0.0
        lut[ch] = np.round(np.clip(xs_grid + smooth_d, 0.0, 255.0)).astype(np.uint8)
    return lut, mean_err


def apply_color_lut(rgba_arr: Any, lut: Any) -> Any:
    if lut is None:
        return rgba_arr
    out = rgba_arr.copy()
    m = out[:, :, 3] > 0
    for ch in range(3):
        out[m, ch] = lut[ch][out[m, ch]]
    return out


def _process_single_animation(task: dict[str, Any]) -> dict[str, Any]:
    import numpy as np
    from PIL import Image

    anim = task["anim"]
    source_dir = Path(task["source_dir"])
    out_dir = Path(task["out_dir"])
    target_w = int(task["target_w"])
    target_h = int(task["target_h"])
    scale_x = float(task["scale_x"])
    scale_y = float(task["scale_y"])
    fps = int(task["fps"])
    quality = int(task["quality"])
    lossless = bool(task["lossless"])
    clean_holes = bool(task["clean_holes"])
    color_match = bool(task["color_match"])
    chain_align = bool(task["chain_align"])
    ref_anchors = task.get("ref_anchors")
    use_direct_patch = bool(task["use_direct_patch"])

    name = str(anim["name"])
    loop = bool(anim["loop"])
    source_fps = int(anim.get("fps", 24))
    hold_last_frame = name in HOLD_LAST_FRAME_CLIPS
    dest_file = f"{name}.webp"
    dest_path = out_dir / dest_file

    cleaned_px_total = 0
    color_drift = 0.0

    if use_direct_patch:
        rel_webp = anim["webp_24fps"] if fps == 24 else anim["webp_12fps"]
        src_webp_path = source_dir / rel_webp
        if not src_webp_path.is_file():
            raise FileNotFoundError(f"Missing source WebP: {src_webp_path}")
        raw_bytes = src_webp_path.read_bytes()
        desired_loop = 0 if loop else 1
        patched = patch_webp_loop_count(raw_bytes, desired_loop)
        dest_path.write_bytes(patched)
        exported_frames = int(anim["frames"]) if fps == 24 else max(1, (int(anim["frames"]) + 1) // 2)
        duration_sec = float(anim["duration_sec"])
    else:
        frames_dir = source_dir / anim["frames_dir"]
        png_files = sorted(frames_dir.glob("*.png"))
        if not png_files:
            raise FileNotFoundError(f"No PNG frames found in {frames_dir}")

        step = max(1, round(source_fps / fps)) if fps < source_fps else 1
        selected = png_files[::step]
        frame_duration_ms = max(16, round(1000.0 / fps))

        # 1. Load & clean white-matte holes first (on native original palette)
        cleaned_frames: list[Any] = []
        for frame_path in selected:
            with Image.open(frame_path) as im:
                arr = np.array(im.convert("RGBA"))
            if clean_holes:
                arr, removed_px = clean_leftover_white_holes(arr)
                cleaned_px_total += removed_px
            cleaned_frames.append(arr)

        # 2. Compute per-clip palette LUT relative to 01_idle__stand_loop
        lut = None
        if color_match and ref_anchors is not None and name != "01_idle__stand_loop":
            n_frames = len(cleaned_frames)
            sample_idxs = [int(round(i * (n_frames - 1) / 5.0)) for i in range(6)] if n_frames > 1 else [0]
            src_anchors = sample_character_anchors([cleaned_frames[i] for i in sample_idxs])
            lut, color_drift = build_color_lut(src_anchors, ref_anchors)

        # 3. Apply chain geometric alignment + color LUT + optional resize
        align_cfg = CHAIN_ALIGN_TRANSFORMS.get(name) if chain_align else None
        n_total = len(cleaned_frames)
        images = []
        for idx, arr in enumerate(cleaned_frames):
            if align_cfg is not None:
                if align_cfg["mode"] == "constant":
                    arr = apply_similarity_transform(
                        arr,
                        float(align_cfg["scale"]),
                        float(align_cfg["dx"]),
                        float(align_cfg["dy"]),
                    )
                elif align_cfg["mode"] == "fade_out":
                    t = idx / max(1, n_total - 1)
                    fade_frac = float(align_cfg.get("fade_frac", 0.45))
                    if t < fade_frac:
                        u = t / fade_frac
                        # Smoothstep ease-out to identity
                        w_keep = 1.0 - (u * u * (3.0 - 2.0 * u))
                        sc = 1.0 + (float(align_cfg["scale"]) - 1.0) * w_keep
                        dx = float(align_cfg["dx"]) * w_keep
                        dy = float(align_cfg["dy"]) * w_keep
                        arr = apply_similarity_transform(arr, sc, dx, dy)
            if lut is not None:
                arr = apply_color_lut(arr, lut)
            rgba_im = Image.fromarray(arr, mode="RGBA")
            if rgba_im.size != (target_w, target_h):
                rgba_im = rgba_im.resize((target_w, target_h), Image.Resampling.LANCZOS)
            images.append(rgba_im)
        cleaned_frames.clear()

        try:
            images[0].save(
                dest_path,
                format="WEBP",
                save_all=True,
                append_images=images[1:],
                duration=frame_duration_ms,
                loop=0 if loop else 1,
                lossless=lossless,
                quality=quality,
                method=4,
                background=(0, 0, 0, 0),
            )
        finally:
            for im in images:
                im.close()

        exported_frames = len(selected)
        duration_sec = round(exported_frames / fps, 2)

    size_bytes = dest_path.stat().st_size
    bbox, head_box = build_boxes(anim, scale_y, target_w, target_h)
    avg_cleaned = round(cleaned_px_total / max(1, exported_frames), 1)

    return {
        "order": int(task["order"]),
        "size_bytes": size_bytes,
        "avg_cleaned": avg_cleaned,
        "color_drift": round(color_drift, 2),
        "meta": {
            "name": name,
            "file": dest_file,
            "group": anim["group"],
            "chain": anim.get("chain"),
            "chain_order": anim.get("chain_order"),
            "role": anim["role"],
            "loop": loop,
            "hold_last_frame": hold_last_frame,
            "prev_states": anim.get("prev_states", []),
            "next_states": anim.get("next_states", []),
            "desc": anim.get("desc", ""),
            "fps": fps,
            "frames": exported_frames,
            "duration_sec": duration_sec,
            "canvas_size": [target_w, target_h],
            "anchor_center_x": round(float(anim["anchor_center_x"]) * scale_x, 2),
            "anchor_foot_y_stand": round(float(anim["anchor_foot_y_stand"]) * scale_y, 2),
            "anchor_foot_y_sit": round(float(anim["anchor_foot_y_sit"]) * scale_y, 2),
            "bbox": bbox,
            "headBox": head_box,
            "size_kb": round(size_bytes / 1024.0, 1),
        },
    }


def build_boxes(anim: dict[str, Any], scale: float, width: int, height: int) -> tuple[dict[str, int], dict[str, int]]:
    char_h = max(1, round(float(anim.get("first_frame_char_h", 726)) * scale))
    bot_y = round(float(anim.get("first_frame_bot_y", anim.get("anchor_foot_y_stand", 868.0))) * scale)
    center_x = round(float(anim.get("anchor_center_x", width / 2.0)) * scale)

    top_y = max(0, bot_y - char_h)
    box_w = min(width, max(1, round(char_h * 0.68)))
    box_x = max(0, min(width - box_w, round(center_x - box_w / 2.0)))
    bbox = {
        "x": box_x,
        "y": top_y,
        "width": box_w,
        "height": min(height - top_y, char_h),
    }

    head_w = min(box_w, max(1, round(char_h * 0.48)))
    head_h = max(1, round(char_h * 0.42))
    head_x = max(0, min(width - head_w, round(center_x - head_w / 2.0)))
    head_box = {
        "x": head_x,
        "y": top_y,
        "width": head_w,
        "height": min(height - top_y, head_h),
    }
    return bbox, head_box


def compute_idle_reference_anchors(
    source_dir: Path,
    source_manifest: dict[str, Any],
    clean_holes: bool,
) -> dict[str, list[float] | None] | None:
    import numpy as np
    from PIL import Image

    idle_anim = next(
        (a for a in source_manifest["animations"] if a["name"] == "01_idle__stand_loop"),
        None,
    )
    if idle_anim is None:
        return None
    frames_dir = source_dir / idle_anim["frames_dir"]
    png_files = sorted(frames_dir.glob("*.png"))
    if not png_files:
        return None
    n = len(png_files)
    idxs = [int(round(i * (n - 1) / 5.0)) for i in range(6)] if n > 1 else [0]
    samples = []
    for i in idxs:
        with Image.open(png_files[i]) as im:
            arr = np.array(im.convert("RGBA"))
        if clean_holes:
            arr, _ = clean_leftover_white_holes(arr)
        samples.append(arr)
    return sample_character_anchors(samples)


def import_animations(
    source_dir: Path,
    out_dir: Path,
    scale: float,
    fps: int,
    quality: int,
    lossless: bool,
    clean_holes: bool,
    color_match: bool,
    chain_align: bool,
    workers: int,
) -> dict[str, Any]:
    manifest_path = source_dir / "animations_manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing source manifest: {manifest_path}")

    source_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    unified = source_manifest["unified_canvas"]
    src_w = int(unified["width"])
    src_h = int(unified["height"])
    target_w = max(2, round(src_w * scale))
    target_h = max(2, round(src_h * scale))
    scale_x = target_w / src_w
    scale_y = target_h / src_h

    out_dir.mkdir(parents=True, exist_ok=True)
    use_direct_patch = (
        (not clean_holes)
        and (not color_match)
        and (not chain_align)
        and abs(scale - 1.0) < 1e-6
        and fps in (24, 12)
    )
    ref_anchors = (
        compute_idle_reference_anchors(source_dir, source_manifest, clean_holes)
        if (color_match and not use_direct_patch)
        else None
    )

    tasks = [
        {
            "order": idx,
            "anim": anim,
            "source_dir": str(source_dir),
            "out_dir": str(out_dir),
            "target_w": target_w,
            "target_h": target_h,
            "scale_x": scale_x,
            "scale_y": scale_y,
            "fps": fps,
            "quality": quality,
            "lossless": lossless,
            "clean_holes": clean_holes,
            "color_match": color_match,
            "chain_align": chain_align,
            "ref_anchors": ref_anchors,
            "use_direct_patch": use_direct_patch,
        }
        for idx, anim in enumerate(source_manifest["animations"])
    ]

    results: list[dict[str, Any]] = []
    max_workers = max(1, min(workers, len(tasks)))
    if max_workers == 1 or use_direct_patch:
        for t in tasks:
            res = _process_single_animation(t)
            results.append(res)
            m = res["meta"]
            print(
                f"[ok] {m['file']:44s} {target_w}x{target_h} @{fps}fps "
                f"loop={'inf' if m['loop'] else '1  '} {res['size_bytes'] / 1024.0:8.1f} KB "
                f"(cleaned {res['avg_cleaned']:6.1f} px/f, colorDrift={res['color_drift']:4.1f})",
                flush=True,
            )
    else:
        with ProcessPoolExecutor(max_workers=max_workers) as ex:
            futs = [ex.submit(_process_single_animation, t) for t in tasks]
            for fut in as_completed(futs):
                res = fut.result()
                results.append(res)
                m = res["meta"]
                print(
                    f"[ok] {m['file']:44s} {target_w}x{target_h} @{fps}fps "
                    f"loop={'inf' if m['loop'] else '1  '} {res['size_bytes'] / 1024.0:8.1f} KB "
                    f"(cleaned {res['avg_cleaned']:6.1f} px/f, colorDrift={res['color_drift']:4.1f})",
                    flush=True,
                )

    results.sort(key=lambda r: r["order"])
    animations_out = [r["meta"] for r in results]
    total_bytes = sum(r["size_bytes"] for r in results)
    expected_files = {m["file"] for m in animations_out}

    for existing in out_dir.glob("*.webp"):
        if existing.name not in expected_files:
            existing.unlink()

    out_manifest = {
        "schema_version": "1.0",
        "preset": {
            "scale": scale,
            "fps": fps,
            "clean_holes": clean_holes,
            "color_match": color_match,
            "chain_align": chain_align,
            "mode": "patch-copy" if use_direct_patch else "clean-reencode",
        },
        "canvas": {
            "width": target_w,
            "height": target_h,
        },
        "anchor": {
            "centerX": round(float(unified["anchor_center_x"]) * scale_x, 2),
            "footYStand": round(float(unified["anchor_foot_y_stand"]) * scale_y, 2),
            "footYSit": round(float(unified["anchor_foot_y_sit"]) * scale_y, 2),
        },
        "chains": source_manifest["chains"],
        "animations": animations_out,
    }

    (out_dir / "manifest.json").write_text(
        json.dumps(out_manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print(
        f"\nImported {len(animations_out)} animations into {out_dir}\n"
        f"Canvas: {target_w}x{target_h} @{fps}fps | Clean: {clean_holes} | ColorMatch: {color_match} | ChainAlign: {chain_align} | Total size: {total_bytes / (1024 * 1024):.2f} MB"
    )
    return out_manifest


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Import chibi animated WebP pack into antigravity-pet (read-only on source)."
    )
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Source final_pet_pack directory")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Destination animations directory")
    parser.add_argument(
        "--scale",
        type=float,
        default=1.0,
        help="Scale factor relative to native 720x938 (default: 1.0; optional: 0.75, 0.5)",
    )
    parser.add_argument(
        "--fps",
        type=int,
        default=24,
        choices=[12, 24],
        help="Target frame rate (default: 24; optional: 12)",
    )
    parser.add_argument("--quality", type=int, default=92, help="WebP quality when encoding (default: 92)")
    parser.add_argument("--lossless", action="store_true", help="Use lossless WebP encoding")
    parser.add_argument("--no-clean", action="store_true", help="Skip enclosed white-hole cleanup pass")
    parser.add_argument("--no-color-match", action="store_true", help="Skip palette color matching to 01_idle__stand_loop")
    parser.add_argument("--no-chain-align", action="store_true", help="Skip coding/reading chain seam alignment")
    parser.add_argument(
        "--workers",
        type=int,
        default=min(6, max(1, (os.cpu_count() or 4) // 2)),
        help="Parallel worker processes for frame cleaning & WebP encoding",
    )
    args = parser.parse_args()

    if not (0.2 <= args.scale <= 1.0):
        print("--scale must be between 0.2 and 1.0", file=sys.stderr)
        return 2

    import_animations(
        source_dir=args.source,
        out_dir=args.out,
        scale=args.scale,
        fps=args.fps,
        quality=args.quality,
        lossless=args.lossless,
        clean_holes=not args.no_clean,
        color_match=not args.no_color_match,
        chain_align=not args.no_chain_align,
        workers=args.workers,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
