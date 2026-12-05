# Movable Type Generator

Makes printable movable type (STL) from a font file. This first stage is a
command-line test piece, to prove the dimensions on a real printer and press
before the web app is built.

## Run

Needs Python 3, Pillow and OpenSCAD.

    python3 make_test_sorts.py

By default this makes H, n, o and i in DejaVu Serif at 48 pt, in `out/`.
It takes about five minutes. See `--help` for options such as `--font`,
`--points` and `--chars`.

## Dimensions

| | |
|---|---|
| Point | 0.013837 in (0.3515 mm) |
| Body at 48 pt | 16.870 mm |
| Type height | 0.918 in (23.317 mm) |
| Face above shoulder | 1.5 mm |
| Slope of letter sides | 15 degrees |
| Foot chamfer | 0.4 mm |
| Nick | on the side below the foot of the letter, 7 mm above the feet |

## Printing the test piece

- Print `out/48pt_plate.stl` face up, feet on the bed, at 100% scale.
- Use 0.1 mm layers if you can. Slicers round height to whole layers.

## What to check

1. Height against type high, on every sort.
2. Body (nominal 16.870 mm) against your 48 pt spacing material.
3. Set widths, nominal: H 14.712, n 10.865, o 10.157, i 5.395 mm.
4. Lock up with metal spacing and pull a proof.

If width or body is off, correct it with `--adjust-width` and
`--adjust-body` (mm, negative makes the sort smaller). For height, change
`--height`.

## Limits so far

- Tested only with DejaVu Serif, H n o i, at 48 pt.
- Fonts whose letters and digits do not fit within the em are rejected.
- Characters reaching past the letters and digits are rejected.
- No kerns, ligatures or quantities yet.
