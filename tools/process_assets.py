#!/usr/bin/env python3
"""Batch asset pipeline: white-background character art -> transparent WebP sprites.

    python tools/process_assets.py            # build sprites + manifest, verify
    python tools/process_assets.py --qa       # also write tools/qa preview sheets
    python tools/process_assets.py --qa --debug   # + hole diagnostics

Rules enforced here:
  * flood-fill background removal from the four borders (never a global white threshold)
  * only *strictly* white, dark-outline-enclosed, head-avoiding holes are punched
  * edge pixels are colour-decontaminated against white and slightly shrunk
  * one global scale (768x1024 -> 600x800); one shared (dx, dy) per pose group
  * no mirroring, no per-image rescaling
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "character" / "raw_q"
SPRITES = ROOT / "character" / "sprites"
QA_DIR = ROOT / "tools" / "qa"

SRC_W, SRC_H = 768, 1024
OUT_W, OUT_H = 600, 800
SCALE = OUT_W / SRC_W  # 0.78125, uniform for every sprite
ANCHOR_X = 300
GROUND_Y = 766  # feet / seat contact line in the 600x800 canvas

WHITE_TOL = 250        # channel floor for "background white" connectivity
BAND = 3               # anti-alias fringe width (px)
SPECK_AREA = 40        # tiny isolated alpha blobs are background noise

HOLE_MIN_AREA = 60
HOLE_MAX_AREA = 14000
HOLE_TOL = 244         # enclosed holes carry AA haze: allow 244..255
HOLE_MEAN_MIN = 248.5  # ...but the average must still be nearly pure white
HOLE_MIN_DARK_RING = 0.20  # >=20% of the immediate ring must be line art / hair
HOLE_MIN_THICK = 15    # must survive a 1px erosion: rejects 1-2px rims / highlights

# --------------------------------------------------------------------------- #
# naming
# --------------------------------------------------------------------------- #
POSE_NAMES = [
    "angry", "celebrate", "coding", "dangle", "error", "heart", "idle",
    "reading", "running", "searching", "sit", "sleep", "smug", "star_toss",
    "stretch", "tail", "thinking", "waiting_user", "wake", "yawn",
]

POSE_INFO = {
    "idle":        {"defaultExpr": "smile",       "blinkExpr": "closed",       "exprs": ["smile", "calm", "closed", "aggrieved", "shy", "pout", "surprised"]},
    "wake":        {"defaultExpr": "smile",       "blinkExpr": None,           "exprs": ["smile"]},
    "thinking":    {"defaultExpr": "serious",     "blinkExpr": "closed",       "exprs": ["serious", "closed"]},
    "coding":      {"defaultExpr": "serious",     "blinkExpr": "closed",       "exprs": ["serious", "closed"]},
    "running":     {"defaultExpr": "serious",     "blinkExpr": "closed",       "exprs": ["serious", "closed"]},
    "reading":     {"defaultExpr": "serious",     "blinkExpr": "closed",       "exprs": ["serious", "closed"]},
    "searching":   {"defaultExpr": "serious",     "blinkExpr": "closed",       "exprs": ["serious", "closed"]},
    "waiting_user": {"defaultExpr": "surprised",  "blinkExpr": None,           "exprs": ["surprised", "aggrieved"]},
    "sit":         {"defaultExpr": "calm",        "blinkExpr": "closed",       "exprs": ["calm", "closed"]},
    "error":       {"defaultExpr": "panic",       "blinkExpr": None,           "exprs": ["panic"]},
    "celebrate":   {"defaultExpr": "closed_smile", "blinkExpr": None,          "exprs": ["closed_smile"]},
    "sleep":       {"defaultExpr": "closed",      "blinkExpr": None,           "exprs": ["closed"]},
    "dangle":      {"defaultExpr": "surprised",   "blinkExpr": None,           "exprs": ["surprised"]},
    "stretch":     {"defaultExpr": "closed",      "blinkExpr": None,           "exprs": ["closed"]},
    "yawn":        {"defaultExpr": "closed",      "blinkExpr": None,           "exprs": ["closed"]},
    "tail":        {"defaultExpr": "smile",       "blinkExpr": None,           "exprs": ["smile"]},
    "star_toss":   {"defaultExpr": "smile",       "blinkExpr": None,           "exprs": ["smile"]},
    "smug":        {"defaultExpr": "smug",        "blinkExpr": None,           "exprs": ["smug"]},
    "angry":       {"defaultExpr": "angry",       "blinkExpr": None,           "exprs": ["angry"]},
    "heart":       {"defaultExpr": "shy",         "blinkExpr": None,           "exprs": ["shy"]},
}

POSE_ORDER = {p: i for i, p in enumerate(POSE_NAMES)}


def parse_stem(stem: str) -> tuple[str, str]:
    for pose in sorted(POSE_NAMES, key=len, reverse=True):
        if stem.startswith(pose + "_"):
            expr = stem[len(pose) + 1:]
            if not expr:
                raise ValueError(f"missing expression in {stem}")
            return pose, expr
    raise ValueError(f"unknown pose prefix: {stem}")


# --------------------------------------------------------------------------- #
# matting
# --------------------------------------------------------------------------- #
def _remove_specks(alpha: np.ndarray) -> int:
    """Drop tiny disconnected alpha blobs (background noise that survived)."""
    solid = alpha > 0.04
    lab, n = ndi.label(solid)
    if not n:
        return 0
    sizes = ndi.sum(solid, lab, np.arange(1, n + 1))
    kill = np.zeros(n, bool)
    kill[sizes < SPECK_AREA] = True
    if not kill.any():
        return 0
    drop = kill[lab - 1]
    alpha[drop] = 0.0
    return int(kill.sum())


def detect_eyes(rgb: np.ndarray):
    """Locate the red and yellow irises (upper canvas only) -> eye guard box."""
    R, G, B = rgb[..., 0].astype(np.int16), rgb[..., 1].astype(np.int16), rgb[..., 2].astype(np.int16)
    top = np.zeros(R.shape, bool)
    top[:int(0.42 * R.shape[0])] = True
    red = (R > 140) & (G < 95) & (B < 120) & (R - G > 85) & top
    yel = (R > 170) & (G > 140) & (B < 150) & (R - B > 95) & (G - B > 55) & top
    found = {}
    for key, mask, min_area in (("red", red, 30), ("yellow", yel, 30)):
        lab, n = ndi.label(mask)
        if not n:
            continue
        sizes = ndi.sum(mask, lab, np.arange(1, n + 1))
        k = int(np.argmax(sizes)) + 1
        if sizes[k - 1] < min_area:
            continue
        ys, xs = np.nonzero(lab == k)
        found[key] = (float(xs.mean()), float(ys.mean()))
    if not found:
        return None, None
    centres = list(found.values())
    if "red" in found and "yellow" in found:
        axis = (found["red"][0] + found["yellow"][0]) / 2.0
    elif "red" in found:
        # red iris sits ~51 px left of the face axis in every pose
        axis = found["red"][0] + 51.0
    else:
        axis = None  # a lone yellow blob is unreliable (hands can cover an eye)
    xs = [c[0] for c in centres]
    ys = [c[1] for c in centres]
    if len(found) == 1:
        cx, cy = centres[0]
        ys = [cy]
        xs = [cx - 58, cx + 58]
    box = (int(min(xs) - 58), int(max(xs) + 58),
           int(min(ys) - 44), int(max(ys) + 44))  # x0,x1,y0,y1
    return axis, box


def build_rgba(rgb: np.ndarray, eye_box, debug: bool, name: str):
    """rgb uint8 HxWx3 -> rgba uint8 HxWx4 (soft edges, decontaminated colour)."""
    h, w, _ = rgb.shape
    mn = rgb.min(2)
    near_white = mn >= WHITE_TOL

    lab, n = ndi.label(near_white)
    border_ids = set(np.unique(np.concatenate(
        [lab[0], lab[-1], lab[:, 0], lab[:, -1]])).tolist()) - {0}
    bg = np.isin(lab, list(border_ids)) if border_ids else np.zeros((h, w), bool)

    # ---- enclosed background holes (leg gap, arm gap, hair gaps) ----
    # labelled at a looser floor than the outer flood: enclosed pockets keep some
    # AA haze, but clothing whites are excluded by mean-purity, dark ring and
    # thickness (thin 1-2 px rims are shading, not background).
    holes = []
    hole_lab, hn = ndi.label(mn >= HOLE_TOL)
    if hn:
        hole_border = set(np.unique(np.concatenate(
            [hole_lab[0], hole_lab[-1], hole_lab[:, 0], hole_lab[:, -1]])).tolist()) - {0}
        sizes = ndi.sum(mn >= HOLE_TOL, hole_lab, np.arange(1, hn + 1))
        objs = ndi.find_objects(hole_lab)
        for i in range(1, hn + 1):
            if i in hole_border or not (HOLE_MIN_AREA <= sizes[i - 1] <= HOLE_MAX_AREA):
                continue
            sl = objs[i - 1]
            y0 = max(sl[0].start - 3, 0)
            y1 = min(sl[0].stop + 3, h)
            x0 = max(sl[1].start - 3, 0)
            x1 = min(sl[1].stop + 3, w)
            sub_mn = mn[y0:y1, x0:x1]
            comp = (hole_lab[y0:y1, x0:x1] == i)
            vals = sub_mn[comp]
            if vals.mean() < HOLE_MEAN_MIN:
                continue
            if ndi.binary_erosion(comp, iterations=1).sum() < HOLE_MIN_THICK:
                continue
            ring = ndi.binary_dilation(comp, iterations=2) & ~comp
            ring_vals = sub_mn[ring]
            if ring_vals.size == 0 or (ring_vals < 210).mean() < HOLE_MIN_DARK_RING:
                continue
            bx0, bx1 = sl[1].start, sl[1].stop
            by0, by1 = sl[0].start, sl[0].stop
            # never punch eye whites / highlights around the eyes
            if eye_box is not None and not (bx1 < eye_box[0] or bx0 > eye_box[1]
                                            or by1 < eye_box[2] or by0 > eye_box[3]):
                if debug:
                    print(f"    [hole] {name} skip(eye) area={int(sizes[i-1])} bbox=({bx0},{by0},{bx1-bx0},{by1-by0})")
                continue
            bg[y0:y1, x0:x1] |= comp
            holes.append({"area": int(sizes[i - 1]),
                          "bbox": [int(bx0), int(by0), int(bx1 - bx0), int(by1 - by0)]})
            if debug:
                print(f"    [hole] {name} cut area={holes[-1]['area']} bbox={holes[-1]['bbox']}")

    # ---- pale islands floating in the background (white sparkle effects) ----
    # The art occasionally carries near-white effect dots outside the line art;
    # they are invisible on white but read as white dust after matting.
    fg_lab, fn = ndi.label(~bg, structure=np.ones((3, 3), bool))
    if fn > 1:
        fg_sizes = ndi.sum(~bg, fg_lab, np.arange(1, fn + 1))
        main = int(np.argmax(fg_sizes)) + 1
        objs = ndi.find_objects(fg_lab)
        for i in range(1, fn + 1):
            if i == main or fg_sizes[i - 1] > 600:
                continue
            sl = objs[i - 1]
            comp = (fg_lab[sl] == i)
            if rgb[sl][comp].min() >= 235:
                bg[sl] |= comp

    # ---- soft alpha on the anti-alias fringe ----
    band = ndi.binary_dilation(bg, iterations=BAND) & ~bg
    core = ~bg & ~band

    # unmix against the nearest *coloured* core pixel: choosing a white core
    # through a 1 px hair strand would falsely keep white gap pixels opaque
    solid = core & (mn < 240)
    if solid.any():
        dist_s, (iy, ix) = ndi.distance_transform_edt(~solid, return_indices=True)
        Fc = rgb[iy, ix].astype(np.float32)
    else:
        dist_s = np.full((h, w), 1e6)
        Fc = rgb.astype(np.float32)
    C = rgb.astype(np.float32)
    d = 255.0 - Fc
    dd = (d * d).sum(2)
    alpha = ((255.0 - C) * d).sum(2) / np.maximum(dd, 1e-6)
    alpha = np.clip(alpha, 0.0, 1.0)
    # deep inside flat white cloth there is nothing to unmix: stay opaque
    alpha[dist_s > 6.0] = 1.0
    # slight shrink + smooth so the silhouette reads crisp on dark backgrounds
    a_soft = np.clip((alpha - 0.08) / 0.92, 0.0, 1.0)
    a_soft = a_soft * a_soft * (3.0 - 2.0 * a_soft)

    out_a = np.ones((h, w), np.float32)
    out_a[bg] = 0.0
    out_a[band] = a_soft[band]

    # white rim cleanup: near-white pixels that are *connected to the background*
    # inside a 3 px shell are fringe (or white sparkle effects); erode only from
    # the background so no isolated pinholes are punched inside the artwork
    shell = bg.copy()
    for _ in range(3):
        grow = (ndi.binary_dilation(shell, iterations=1)
                & (out_a > 0.5) & (mn >= 246))
        if not grow.any():
            break
        shell |= grow
    out_a[shell] = 0.0

    # ---- colour decontamination against white ----
    safe = np.maximum(out_a, 0.06)[..., None]
    rgb_f = np.where(out_a[..., None] > 0.0,
                     (C - (1.0 - safe) * 255.0) / safe, 0.0)
    rgb_f[~band] = C[~band]
    rgb_f = np.clip(rgb_f, 0.0, 255.0)

    _remove_specks(out_a)

    # fill 1-20 px pinholes left inside the artwork (AA projection can punch them)
    pin = out_a <= 0.2
    plab, pn = ndi.label(pin)
    if pn:
        pborder = set(np.unique(np.concatenate(
            [plab[0], plab[-1], plab[:, 0], plab[:, -1]])).tolist()) - {0}
        psizes = ndi.sum(pin, plab, np.arange(1, pn + 1))
        tiny = [i for i in range(1, pn + 1) if i not in pborder and psizes[i - 1] <= 20]
        if tiny:
            fill = np.isin(plab, tiny)
            _, (fy, fx) = ndi.distance_transform_edt(fill, return_indices=True)
            out_a[fill] = 1.0
            rgb_f[fill] = rgb[fy[fill], fx[fill]]

    rgb_u = np.clip(rgb_f + 0.5, 0, 255).astype(np.uint8)
    a_u = np.clip(out_a * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return np.dstack([rgb_u, a_u]), holes


# --------------------------------------------------------------------------- #
# scaling / layout
# --------------------------------------------------------------------------- #
def resize_premultiplied(rgba: np.ndarray) -> np.ndarray:
    """768x1024 -> 600x800, resampling premultiplied colour (no dark/blur halo)."""
    a = rgba[..., 3].astype(np.float32) / 255.0
    rgb = rgba[..., :3].astype(np.float32)
    pm = rgb * a[..., None]
    chans = []
    for c in range(3):
        im = Image.fromarray(pm[..., c], mode="F")
        chans.append(np.asarray(im.resize((OUT_W, OUT_H), Image.LANCZOS)))
    a_small = np.asarray(Image.fromarray(a, mode="F").resize((OUT_W, OUT_H), Image.LANCZOS))
    a_small = np.clip(a_small, 0.0, 1.0)
    out_rgb = np.where(a_small[..., None] > 1e-4,
                       np.stack(chans, -1) / np.maximum(a_small[..., None], 1e-4), 0.0)
    out = np.dstack([np.clip(out_rgb + 0.5, 0, 255).astype(np.uint8),
                     np.clip(a_small * 255.0 + 0.5, 0, 255).astype(np.uint8)])
    return out


def shift_rgba(rgba: np.ndarray, dx: int, dy: int) -> np.ndarray:
    out = np.zeros_like(rgba)
    h, w = rgba.shape[:2]
    sx0, sy0 = max(0, -dx), max(0, -dy)
    dx0, dy0 = max(0, dx), max(0, dy)
    cw, ch = w - abs(dx), h - abs(dy)
    if cw > 0 and ch > 0:
        out[dy0:dy0 + ch, dx0:dx0 + cw] = rgba[sy0:sy0 + ch, sx0:sx0 + cw]
    return out


def bbox_of(rgba: np.ndarray, thresh: int = 10):
    ys, xs = np.nonzero(rgba[..., 3] > thresh)
    if not len(xs):
        return None
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max(), ys.max()
    return {"x": int(x0), "y": int(y0), "width": int(x1 - x0 + 1), "height": int(y1 - y0 + 1)}


def union_bbox(boxes):
    x0 = min(b["x"] for b in boxes)
    y0 = min(b["y"] for b in boxes)
    x1 = max(b["x"] + b["width"] for b in boxes)
    y1 = max(b["y"] + b["height"] for b in boxes)
    return {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}


# --------------------------------------------------------------------------- #
# pipeline
# --------------------------------------------------------------------------- #
def collect_inputs():
    files = sorted(p for p in RAW.glob("*.png") if not p.name.startswith("_"))
    items = []
    for p in files:
        pose, expr = parse_stem(p.stem)
        items.append({"path": p, "name": p.stem, "pose": pose, "expr": expr})
    return items


def process(debug: bool):
    items = collect_inputs()
    missing_pose = {it["pose"] for it in items} - set(POSE_INFO)
    if missing_pose:
        raise SystemExit(f"no POSE_INFO for: {sorted(missing_pose)}")
    groups: dict[str, list[dict]] = {}
    for it in items:
        groups.setdefault(it["pose"], []).append(it)

    SPRITES.mkdir(parents=True, exist_ok=True)
    report = {"sprites": {}, "groups": {}, "holes": {}, "offsets": {}}

    for pose in POSE_NAMES:
        if pose not in groups:
            continue
        info = POSE_INFO[pose]
        group = sorted(groups[pose], key=lambda g: g["expr"])
        raws = {}
        axes = {}
        eye_boxes = []
        for it in group:
            rgb = np.asarray(Image.open(it["path"]).convert("RGB"))
            if rgb.shape[:2] != (SRC_H, SRC_W):
                raise SystemExit(f"{it['name']}: unexpected size {rgb.shape[1]}x{rgb.shape[0]}")
            raws[it["expr"]] = rgb
            axis, box = detect_eyes(rgb)
            if axis is not None:
                axes[it["expr"]] = axis
                eye_boxes.append(box)
        eye_box = None
        if eye_boxes:
            eye_box = (min(b[0] for b in eye_boxes), max(b[1] for b in eye_boxes),
                       min(b[2] for b in eye_boxes), max(b[3] for b in eye_boxes))
        axis_raw = axes.get(info["defaultExpr"])
        if axis_raw is None and axes:
            axis_raw = axes[sorted(axes)[0]]

        scaled = {}
        for it in group:
            rgba, holes = build_rgba(raws[it["expr"]], eye_box, debug, it["name"])
            report["holes"][it["name"]] = holes
            scaled[it["expr"]] = resize_premultiplied(rgba)
            it["rgba"] = scaled[it["expr"]]

        primary = info["defaultExpr"]
        boxes = {e: bbox_of(img) for e, img in scaled.items()}
        pbox = boxes[primary]
        ubox = union_bbox([b for b in boxes.values() if b])
        # horizontal: face axis (or silhouette centre) on the anchor
        if axis_raw is not None:
            axis_scaled = axis_raw * SCALE
        else:
            axis_scaled = ubox["x"] + ubox["width"] / 2.0
        dx = ANCHOR_X - round(axis_scaled)
        # vertical: contact line on the ground; dangling pose is only kept in-frame
        if pose == "dangle":
            dy = 16 - ubox["y"]
            if ubox["y"] + ubox["height"] + dy > OUT_H - 6:
                dy = OUT_H - 6 - (ubox["y"] + ubox["height"])
        else:
            dy = GROUND_Y - (pbox["y"] + pbox["height"])
        # keep every pixel of every expression inside the canvas
        if ubox["x"] + dx < 2:
            dx = 2 - ubox["x"]
        if ubox["x"] + ubox["width"] + dx > OUT_W - 2:
            dx = OUT_W - 2 - (ubox["x"] + ubox["width"])
        if ubox["y"] + ubox["height"] + dy > OUT_H - 2:
            dy = OUT_H - 2 - (ubox["y"] + ubox["height"])
        if ubox["y"] + dy < 2:
            dy = 2 - ubox["y"]

        offsets = {"dx": int(dx), "dy": int(dy)}
        report["offsets"][pose] = offsets

        for it in group:
            img = shift_rgba(it["rgba"], dx, dy)
            out_path = SPRITES / f"{it['name']}.webp"
            Image.fromarray(img, "RGBA").save(
                out_path, "WEBP", lossless=True, method=6,
                exact=False, quality=100)
            bb = bbox_of(img)
            hb = head_box(bb)
            report["sprites"][it["name"]] = {
                "pose": pose, "expr": it["expr"], "file": out_path.name,
                "bbox": bb, "headBox": hb,
            }

        got = sorted(e for e in boxes)
        want = sorted(info["exprs"])
        if got != want:
            raise SystemExit(f"{pose}: expr mismatch files={got} manifest={want}")

    manifest = {
        "version": 1,
        "canvas": {"width": OUT_W, "height": OUT_H},
        "anchor": {"x": ANCHOR_X, "groundY": GROUND_Y},
        "poses": {
            pose: POSE_INFO[pose] for pose in POSE_NAMES if pose in groups
        },
        "sprites": {name: report["sprites"][name] for name in sorted(report["sprites"])},
    }
    (SPRITES / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest, report


def head_box(bb: dict) -> dict:
    x = bb["x"] + int(round(bb["width"] * 0.167))
    w = int(round(bb["width"] * 0.667))
    h = int(round(bb["height"] * 0.36))
    return {"x": x, "y": bb["y"], "width": w, "height": h}


# --------------------------------------------------------------------------- #
# QA sheets
# --------------------------------------------------------------------------- #
def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def make_qa(manifest: dict):
    QA_DIR.mkdir(parents=True, exist_ok=True)
    names = list(manifest["sprites"])
    cols = 6
    rows = (len(names) + cols - 1) // cols
    tw, th = 200, 267
    pad, label_h = 8, 20
    sheet_w = cols * (tw + pad) + pad
    sheet_h = rows * (th + label_h + pad) + pad
    font = _font(15)
    for bg_hex, bg_name, fill in (("#1E1E2E", "preview_dark.png", (255, 255, 255)),
                                  ("#FF00FF", "preview_magenta.png", (0, 0, 0))):
        sheet = Image.new("RGB", (sheet_w, sheet_h), bg_hex)
        draw = ImageDraw.Draw(sheet)
        for i, name in enumerate(names):
            r, c = divmod(i, cols)
            x = pad + c * (tw + pad)
            y = pad + r * (th + label_h + pad)
            with Image.open(SPRITES / manifest["sprites"][name]["file"]) as im:
                tile = im.convert("RGBA").resize((tw, th), Image.LANCZOS)
            sheet.paste(tile, (x, y), tile)
            draw.text((x + 2, y + th + 2), name, font=font, fill=fill)
            draw.rectangle([x - 1, y - 1, x + tw, y + th], outline=(90, 90, 110) if bg_name == "preview_dark.png" else (120, 0, 120))
            gy = y + round(th * GROUND_Y / OUT_H)
            draw.line([x, gy, x + tw, gy], fill=(0, 170, 120) if bg_name == "preview_dark.png" else (0, 90, 70))
        sheet.save(QA_DIR / bg_name)
        print(f"  QA {bg_name}  {sheet_w}x{sheet_h}")


def make_hole_debug(report: dict):
    """Red tint over every punched hole, for eyeballing false positives."""
    QA_DIR.mkdir(parents=True, exist_ok=True)
    names = sorted(report["holes"])
    cols, tw, th = 6, 200, 267
    rows = (len(names) + cols - 1) // cols
    pad, label_h = 8, 20
    sheet = Image.new("RGB", (cols * (tw + pad) + pad, rows * (th + label_h + pad) + pad), "#1E1E2E")
    draw = ImageDraw.Draw(sheet)
    font = _font(14)
    for i, name in enumerate(names):
        holes = report["holes"][name]
        if not holes:
            continue
        im = Image.open(SPRITES / f"{name}.webp").convert("RGBA")
        arr = np.asarray(im).copy()
        ox, oy = 0, 0
        for hle in holes:
            x, y, w, h = hle["bbox"]
            arr[y:y + h, x:x + w, 0] = 255
        im2 = Image.fromarray(arr)
        r, c = divmod(i, cols)
        x = pad + c * (tw + pad)
        y = pad + r * (th + label_h + pad)
        tile = im2.resize((tw, th), Image.LANCZOS)
        sheet.paste(tile, (x, y), tile)
        draw.text((x + 2, y + th + 2), name, font=font, fill=(255, 255, 255))
    sheet.save(QA_DIR / "hole_debug.png")
    print(f"  QA hole_debug.png  {sheet.width}x{sheet.height}")


# --------------------------------------------------------------------------- #
# verification (measured, not estimated)
# --------------------------------------------------------------------------- #
def solid_bbox(path: Path, thresh: int = 128):
    with Image.open(path) as im:
        al = np.asarray(im.convert("RGBA"))[..., 3]
    ys, xs = np.nonzero(al > thresh)
    if not len(xs):
        return None
    return (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))


def verify(manifest: dict, report: dict):
    fails = []

    print("\n[1] files / geometry / alpha / size")
    total = 0
    for name, sp in manifest["sprites"].items():
        p = SPRITES / sp["file"]
        if not p.exists():
            fails.append(f"{name}: missing")
            continue
        size = p.stat().st_size
        total += size
        with Image.open(p) as im:
            fmt, mode, dims = im.format, im.mode, im.size
            has_alpha = "A" in mode
        ok = fmt == "WEBP" and mode == "RGBA" and dims == (OUT_W, OUT_H) and has_alpha
        if not ok:
            fails.append(f"{name}: {fmt} {mode} {dims}")
        print(f"  {name:<26} {dims[0]}x{dims[1]} {mode:<5} {size/1024:7.1f} KiB  "
              f"{'OK' if ok else 'FAIL'}")
    print(f"  -> {len(manifest['sprites'])} sprites, total {total/1024/1024:.2f} MiB "
          f"({total/1024:.0f} KiB)")

    print("\n[2] same-pose differential alignment")
    print("    (one shared (dx,dy) per pose; soft bbox = alpha>10, hard bbox = alpha>128)")
    for pose, info in manifest["poses"].items():
        members = [n for n, s in manifest["sprites"].items() if s["pose"] == pose]
        off = report["offsets"][pose]
        print(f"  {pose:<12} offset dx={off['dx']:+d} dy={off['dy']:+d}  "
              f"sprites={len(members)}  bbox bottom={manifest['sprites'][members[0]]['bbox']['y'] + manifest['sprites'][members[0]]['bbox']['height']}")
        if len(members) < 2:
            continue
        base = next(n for n in members if manifest["sprites"][n]["expr"] == info["defaultExpr"])
        b = manifest["sprites"][base]["bbox"]
        hb = solid_bbox(SPRITES / manifest["sprites"][base]["file"])
        for n in sorted(members):
            if n == base:
                continue
            bb = manifest["sprites"][n]["bbox"]
            hn = solid_bbox(SPRITES / manifest["sprites"][n]["file"])
            delta = (bb["x"] - b["x"], bb["y"] - b["y"],
                     bb["width"] - b["width"], bb["height"] - b["height"])
            hdelta = (hn[0] - hb[0], hn[1] - hb[1], hn[2] - hb[2], hn[3] - hb[3])
            if delta == (0, 0, 0, 0):
                verdict = "OK"
            elif hdelta == (0, 0, 0, 0):
                verdict = "OK (soft AA fringe only)"
            else:
                verdict = "SOURCE (art differs outside face)"
            print(f"    {base:<24} -> {n:<24} soft={delta} hard={hdelta}  {verdict}")
            if delta != (0, 0, 0, 0):
                report.setdefault("soft_delta", {})[n] = delta
                report.setdefault("hard_delta", {})[n] = hdelta

    print("\n[3] edge clipping + bbox inventory")
    for name, sp in manifest["sprites"].items():
        bb = sp["bbox"]
        clipped = (bb["x"] <= 0 or bb["y"] <= 0
                   or bb["x"] + bb["width"] >= OUT_W
                   or bb["y"] + bb["height"] >= OUT_H)
        if clipped:
            fails.append(f"{name}: touches canvas edge {bb}")
        print(f"  {name:<26} bbox=({bb['x']:3d},{bb['y']:3d},{bb['width']:3d},{bb['height']:3d}) "
              f"bottom={bb['y']+bb['height']:3d} "
              f"head=({sp['headBox']['x']},{sp['headBox']['y']},{sp['headBox']['width']},{sp['headBox']['height']})"
              f"{'  <-- CLIPPED' if clipped else ''}")

    print("\n[4] punched internal holes")
    n_holes = 0
    for name, holes in report["holes"].items():
        for h in holes:
            n_holes += 1
            print(f"  {name:<26} area={h['area']:5d} bbox={h['bbox']}")
    print(f"  -> {n_holes} holes total")

    print("\n[result]", "PASS" if not fails else f"{len(fails)} FAILURES")
    for f in fails:
        print("  !", f)
    return not fails


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--qa", action="store_true", help="write QA contact sheets to tools/qa")
    ap.add_argument("--debug", action="store_true", help="verbose hole diagnostics")
    args = ap.parse_args()

    manifest, report = process(debug=args.debug)
    print(f"built {len(manifest['sprites'])} sprites -> {SPRITES.relative_to(ROOT)}")
    ok = verify(manifest, report)
    if args.qa:
        print("\n[qa] contact sheets")
        make_qa(manifest)
        if args.debug:
            make_hole_debug(report)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
