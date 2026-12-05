# Movable Type Generator

Turns a font file into printable movable type: one STL per sort, plus filled
build plates. It runs entirely in the browser, so fonts are never uploaded.

**Not yet proven on paper.** The models measure correctly, but print a few
sorts and check them against your own type before making a whole fount.

## Run it

It is a static site with no build step. Any web server will do:

    npm start

then open http://127.0.0.1:8642/. Opening `index.html` as a file will not
work, because browsers block modules and workers loaded that way.

## Use it

1. Choose a `.ttf`, `.otf` or `.woff` font, or try the sample.
2. Set the point size.
3. Choose characters and quantities.
4. Choose your printer type.
5. Check the warnings, then download.

The zip holds `sorts/` (one STL each), `plates/` (every copy arranged for
printing), `sorts.csv` (quantities and widths) and `settings.json`. Keep
`settings.json`: use the same values to make more sorts that match.

Print face up, feet on the bed, at 100% scale. Use 0.1 mm layers if you can.

Spaces and leading are not generated; use your metal ones.

## Dimensions

| | |
|---|---|
| Point | 0.013837 in (0.3515 mm) |
| Type height | 0.918 in (23.317 mm), adjustable |
| Body | the point size |
| Set width | the font's advance, widened if a letter overhangs it |
| Face above shoulder | 1.5 mm |
| Slope of letter sides | 15 degrees |
| Foot bevel | 0.4 mm |
| Nick | on the side below the foot of the letter, 7 mm above the feet |

The baseline is worked out from A-Z, a-z and 0-9, so it stays the same
whichever characters you make. Characters reaching further (some accented
capitals and brackets) are flagged; "Fit all characters" shrinks the letters
to make room.

## After a test print

Measure the sorts with calipers and enter the differences under
"Corrections". The printer settings are remembered in your browser.

## Limits

- No kerning. Ligatures can be made as their own sorts.
- Variable fonts use their default style only. No WOFF2 or TTC files.
- Thin-line warnings are a guide; the printer has the last word.
- The nick position is fixed.
- Laser and CNC output and illustration blocks are not built yet.

## Development

    npm test

| | |
|---|---|
| `src/font.js`, `src/layout.js` | reading the font and placing letters |
| `src/sort.js` | the solid |
| `src/plate.js`, `src/stl.js`, `src/package.js` | the download |
| `src/app.js`, `src/view3d.js`, `src/worker.js` | the page |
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
