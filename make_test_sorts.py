#!/usr/bin/env python3
"""Make a few test sorts (movable type blocks) from a font file, as STL.

Needs OpenSCAD and Pillow. No other dependencies.

Model axes: x = set width, y = body (+y is the top of the letter),
z = height, with the feet at z = 0 and the printing face at z = type height.
"""
import argparse
import math
import string
import struct
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

POINT_MM = 0.013837 * 25.4      # printer's (pica) point
TYPE_HIGH_MM = 0.918 * 25.4     # US/UK type height

# Every sort in a set shares one baseline, so it is placed using the extents of
# this whole reference set, not just the characters being made.
REFERENCE = string.ascii_letters + string.digits


def font_info(path):
    """Return (units per em, Pillow font sized so 1 px = 1 font unit)."""
    data = Path(path).read_bytes()
    if data[:4] not in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
        sys.exit("Need a single .ttf or .otf font file.")
    count = struct.unpack(">H", data[4:6])[0]
    for i in range(count):
        tag, _, offset, _ = struct.unpack(">4sIII", data[12 + 16 * i:28 + 16 * i])
        if tag == b"head":
            upm = struct.unpack(">H", data[offset + 18:offset + 20])[0]
            return upm, ImageFont.truetype(str(path), upm, layout_engine=ImageFont.Layout.BASIC)
    sys.exit("Font has no 'head' table.")


def vertical_extents(font, chars):
    """Highest and lowest ink, in font units above / below the baseline."""
    boxes = [font.getbbox(c, anchor="ls") for c in chars]
    return -min(b[1] for b in boxes), max(b[3] for b in boxes)


def scad_source(a, font_name, char, width, body, baseline, em_mm):
    relief_steps = max(1, round(a.relief / a.step))
    step = a.relief / relief_steps
    shoulder = a.height - a.relief
    spread = math.tan(math.radians(a.draft))
    chamfer = a.foot_chamfer
    quoted = char.replace("\\", "\\\\").replace('"', '\\"')
    return f"""use <{Path(a.font).resolve()}>
W = {width:.5f};  B = {body:.5f};  H = {a.height:.5f};

module glyph() {{
    // mirrored, so that it prints the right way round
    translate([W, {baseline:.5f}]) mirror([1, 0])
        // OpenSCAD's text size is 0.72 of the em
        text("{quoted}", size={em_mm * 0.72:.6f}, font="{font_name}",
             halign="left", valign="baseline", $fn=128);
}}

module block() {{
    // chamfered foot: stops first-layer squish from widening the sort
    hull() {{
        translate([{chamfer}, {chamfer}, 0]) cube([W - {2 * chamfer}, B - {2 * chamfer}, 0.001]);
        translate([0, 0, {chamfer}]) cube([W, B, 0.001]);
    }}
    translate([0, 0, {chamfer}]) cube([W, B, {shoulder - chamfer:.5f}]);
}}

difference() {{
    block();
    // nick, on the side below the foot of the letter
    translate([-1, 0, {a.nick_height}]) rotate([0, 90, 0])
        cylinder(r={a.nick_radius}, h=W + 2, $fn=32);
}}

// raised face with sloped sides, built in thin layers
for (k = [0 : {relief_steps - 1}]) {{
    d = ({relief_steps - 1} - k) * {step * spread:.6f};
    translate([0, 0, {shoulder:.5f} + k * {step:.6f} - 0.001])
        linear_extrude({step:.6f} + 0.001)
            intersection() {{
                offset(r=d, $fn=16) glyph();
                square([W, B]);
            }}
}}
"""


def read_stl(path):
    """Read an ASCII STL into a list of triangles."""
    verts = [tuple(map(float, line.split()[1:4]))
             for line in path.read_text().splitlines()
             if line.strip().startswith("vertex")]
    return [tuple(verts[i:i + 3]) for i in range(0, len(verts), 3)]


def write_stl(path, triangles):
    with open(path, "wb") as f:
        f.write(b"\0" * 80 + struct.pack("<I", len(triangles)))
        for tri in triangles:
            f.write(struct.pack("<12fH", 0, 0, 0, *(v for p in tri for v in p), 0))


def open_edges(triangles):
    """Count edges not matched by an opposite edge. 0 means a closed solid."""
    balance = {}
    for tri in triangles:
        for i in range(3):
            p, q = tri[i], tri[(i + 1) % 3]
            key, sign = ((p, q), 1) if p < q else ((q, p), -1)
            balance[key] = balance.get(key, 0) + sign
    return sum(1 for v in balance.values() if v)


def preview(path, sorts, body, baseline, height):
    """Draw the faces from the STL data: as cut (mirrored) and as printed."""
    k = 4                                  # draw large, then shrink to smooth edges
    scale, gap, pad = 20 * k, 12 * k, 30 * k
    total = sum(s["width"] for s in sorts)
    w = int(total * scale + gap * (len(sorts) - 1) + 2 * pad)
    row = int(body * scale)
    image = Image.new("RGB", (w, 2 * row + 3 * pad), "white")
    for top, flipped in ((pad, False), (2 * pad + row, True)):
        draw = ImageDraw.Draw(image)
        x = pad
        for s in (list(sorts) if flipped else list(reversed(sorts))):
            width = s["width"]

            def at(p, x=x, width=width, top=top, flipped=flipped):
                px = width - p[0] if flipped else p[0]
                return (x + px * scale, top + (body - p[1]) * scale)

            draw.rectangle([x, top, x + width * scale, top + row], outline=(170, 170, 170), width=k)
            base_y = top + (body - baseline) * scale
            draw.line([x, base_y, x + width * scale, base_y], fill=(220, 80, 80), width=k)
            for tri in s["triangles"]:
                if all(abs(p[2] - height) < 1e-3 for p in tri):
                    draw.polygon([at(p) for p in tri], fill="black")
            x += width * scale + (0 if flipped else gap)
    image = image.resize((image.width // k, image.height // k), Image.LANCZOS)
    draw = ImageDraw.Draw(image)
    draw.text((30, 8), "Face of the type (should read backwards)", fill="black")
    draw.text((30, (pad + row) // k + 8), "As printed (set solid)", fill="black")
    image.save(path)


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--font", default="/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf")
    p.add_argument("--points", type=float, default=48)
    p.add_argument("--chars", default="Hnoi")
    p.add_argument("--out", default="out")
    p.add_argument("--height", type=float, default=TYPE_HIGH_MM, help="type height, mm")
    p.add_argument("--relief", type=float, default=1.5, help="face above shoulder, mm")
    p.add_argument("--draft", type=float, default=15, help="slope of letter sides, degrees")
    p.add_argument("--step", type=float, default=0.1, help="layer used to build the slope, mm")
    p.add_argument("--foot-chamfer", type=float, default=0.4, help="mm")
    p.add_argument("--nick-radius", type=float, default=0.9, help="mm")
    p.add_argument("--nick-height", type=float, default=7.0, help="above the feet, mm")
    p.add_argument("--adjust-width", type=float, default=0.0, help="added to set width, mm")
    p.add_argument("--adjust-body", type=float, default=0.0, help="added to body, mm")
    a = p.parse_args()

    upm, font = font_info(a.font)
    family, style = font.getname()
    em_mm = a.points * POINT_MM
    body = em_mm + a.adjust_body

    up, down = vertical_extents(font, REFERENCE)
    if up + down > upm:
        sys.exit(f"Letters span {(up + down) / upm:.3f} em, more than the body. "
                 "Shrink-to-fit is not written yet.")
    baseline = (down + (upm - up - down) / 2) / upm * em_mm
    top, bottom = vertical_extents(font, a.chars)
    if top > up or bottom > down:
        sys.exit("A requested character reaches past the letters and digits; not supported yet.")

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    print(f"{family} {style}, {a.points:g} pt: body {body:.3f} mm, "
          f"type height {a.height:.3f} mm, baseline {baseline:.3f} mm above bottom of body")

    sorts, plate, x = [], [], 0.0
    for char in a.chars:
        width = font.getlength(char) / upm * em_mm + a.adjust_width
        name = f"{a.points:g}pt_U{ord(char):04X}"
        scad, stl = out / f"{name}.scad", out / f"{name}.stl"
        scad.write_text(scad_source(a, f"{family}:style={style}", char,
                                    width, body, baseline, em_mm))
        run = subprocess.run(["openscad", "-o", str(stl), "--export-format", "asciistl",
                              str(scad)], capture_output=True, text=True)
        if run.returncode or "WARNING" in run.stderr:
            sys.exit(f"OpenSCAD problem on {char!r}:\n{run.stderr}")
        triangles = read_stl(stl)
        write_stl(stl, triangles)

        lo = [min(v[i] for t in triangles for v in t) for i in range(3)]
        hi = [max(v[i] for t in triangles for v in t) for i in range(3)]
        face = [v for t in triangles for v in t if abs(v[2] - a.height) < 1e-3]
        ink_h = max(v[1] for v in face) - min(v[1] for v in face)
        box = font.getmask(char, mode="1").getbbox()
        want_ink_h = (box[3] - box[1]) / upm * em_mm
        ink_w = max(v[0] for v in face) - min(v[0] for v in face)
        want_ink_w = (box[2] - box[0]) / upm * em_mm
        # OpenSCAD silently substitutes another font if it cannot find this one
        if abs(ink_h - want_ink_h) > 0.05 or abs(ink_w - want_ink_w) > 0.05:
            sys.exit(f"{char!r} does not match the font: got {ink_w:.3f} x {ink_h:.3f} mm, "
                     f"expected {want_ink_w:.3f} x {want_ink_h:.3f} mm")
        print(f"  {char}: {hi[0] - lo[0]:.3f} x {hi[1] - lo[1]:.3f} x {hi[2] - lo[2]:.3f} mm "
              f"(want {width:.3f} x {body:.3f} x {a.height:.3f}), "
              f"letter height {ink_h:.3f} (font says {want_ink_h:.3f}), "
              f"open edges {open_edges(triangles)}")

        sorts.append({"width": width, "triangles": triangles})
        plate += [tuple((v[0] + x, v[1], v[2]) for v in t) for t in triangles]
        x += width + 5

    write_stl(out / f"{a.points:g}pt_plate.stl", plate)
    preview(out / f"{a.points:g}pt_faces.png", sorts, body, baseline, a.height)
    print(f"Wrote STL files and preview to {out}/")


if __name__ == "__main__":
    main()
