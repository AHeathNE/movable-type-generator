# Movable Type Generator

Makes movable type from a font file, plus matching spacing material and
illustration blocks, for 3D printing, lasercutting or CNC carving. It runs
entirely in the browser, so your files are never uploaded.

**Not yet proven on paper.** The models measure correctly, but make a few
pieces and check them against your own type before making a whole fount.

## Run it

It is a static site with no build step. Any web server will do:

    npm start

then open http://127.0.0.1:8642/. Opening `index.html` as a file will not
work, because browsers block modules and workers loaded that way.

## What it makes

**Type.** Choose a `.ttf`, `.otf` or `.woff` font (or try the sample), a point
size, characters and quantities.

**Spacing and leads.** Spaces and quads (5-to-em to 3-em) for a point size,
and 1 to 12 point leads and slugs in any length. Enter the height of your own
metal spacing: the 0.800 in shown at first is only a placeholder. Strips are
modelled lying flat, so the printer's layers set their thickness. Brass and
copper thins are too fine to print.

**Illustration blocks.** From an SVG drawing, at a width in picas. Dark
colours print and light colours cut away, in the order drawn. Convert text to
outlines first. Gradients and patterns count as black, clipping and masks are
ignored, line ends are rounded and embedded pictures are left out.

## Ways of making

| | files in the zip |
|---|---|
| 3D printing | `sorts/` (one STL each) and `plates/` (every copy arranged) |
| Lasercut faces | `laser/faces_*` to cut, `laser/placement_*` showing where each face goes, `bases/` (STL blocks, shorter by the sheet thickness) |
| CNC carving | `cnc/layout_*` (block and face outlines on your stock) and `models/` (STL) |

Cutting files come as SVG and DXF, in millimetres, already mirrored. In the
laser files the kerf allowance is applied to `faces` only. CNC outlines are
the true face: set tool compensation in your CAM software. Spacing is made by
3D printing only.

Every zip also holds `list.csv` and `settings.json`.

Print face up, feet on the bed, at 100% scale. Use 0.1 mm layers if you can.

## Making more later

Load an earlier `settings.json` (or the whole zip) under "Saved settings",
then choose the same font or drawing. The new pieces will match the old.

## Dimensions

| | |
|---|---|
| Point | 0.013837 in (0.3515 mm) |
| Pica | 12 points (4.2175 mm) |
| Type height | 0.918 in (23.317 mm), adjustable |
| Body | the point size |
| Set width | the font's advance, widened if a letter overhangs it |
| Face above shoulder | 1.5 mm (laser: the sheet thickness) |
| Slope of letter sides | 15 degrees (laser: none) |
| Foot bevel | 0.4 mm |
| Nick | on the side below the foot of the letter, 7 mm above the feet |

The baseline is worked out from A-Z, a-z and 0-9, so it stays the same
whichever characters you make. Characters reaching further (some accented
capitals and brackets) are flagged; "Fit all characters" shrinks the letters
to make room.

## After a test print

Measure the pieces with calipers and enter the differences under
"Corrections". Facts about your equipment are remembered in your browser.

## Limits

- No kerning. Ligatures can be made as their own sorts.
- Variable fonts use their default style only. No WOFF2 or TTC files.
- No tracing of photos or scans: drawings must be vector.
- Thin-line, laser and router warnings are a guide; the machine has the last word.
- The nick position is fixed.

## Development

    npm test

| | |
|---|---|
| `src/font.js`, `src/layout.js` | reading the font and placing letters |
| `src/svg.js`, `src/art.js` | reading drawings |
| `src/spacing.js` | spaces, quads, leads |
| `src/sort.js` | the solids and face outlines |
| `src/plate.js`, `src/stl.js`, `src/vector.js`, `src/package.js` | the download |
| `src/app.js`, `src/draw.js`, `src/view3d.js`, `src/settings.js`, `src/worker.js` | the page |
| `make_test_sorts.py` | the first command-line test piece (needs OpenSCAD) |

## Included third-party files

| | version | license |
|---|---|---|
| [opentype.js](https://github.com/opentypejs/opentype.js) | 2.0.0 | MIT |
| [Manifold](https://github.com/elalish/manifold) | 3.5.5 | Apache-2.0 |
| [three.js](https://github.com/mrdoob/three.js) | 0.187.0 | MIT |
| [fflate](https://github.com/101arrowz/fflate) | 0.8.3 | MIT |
| DejaVu Serif (sample font) | system copy | see `fonts/DejaVu-LICENSE.txt` |

Each library's license is beside it in `vendor/`. Check that your own font's
license allows making physical type from it.

## License

MIT, see [LICENSE](LICENSE). The files in `vendor/` and `fonts/` keep their own
licenses, listed above.
