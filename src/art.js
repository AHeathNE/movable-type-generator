// Turning a drawing's shapes into the face of an illustration block.
import { POINT_MM } from './units.js';
import { scoped } from './sort.js';

export const PICA_MM = 12 * POINT_MM;

/**
 * @param shapes   from readSvg(), y down, any units
 * @param options  picas (block width), margin (mm), wholePicas, invert,
 *                 adjustWidth, adjustBody (mm)
 * @returns a spec for buildSort(), with the drawing's size in artWidth/artHeight
 */
export function composeArt(wasm, shapes, options) {
  const { picas, margin = 0, wholePicas = true, invert = false,
          adjustWidth = 0, adjustBody = 0 } = options;

  // paint the shapes in order, with y turned to point up
  const polygons = scoped((keep) => {
    let result = null;
    for (const { contours, rule, op } of shapes) {
      const flipped = contours.map((c) => c.map(([x, y]) => [x, -y]));
      const shape = keep(wasm.CrossSection.ofPolygons(flipped, rule));
      if (!result) {
        if (op === 'add') result = shape;
        continue;
      }
      result = keep(op === 'add' ? result.add(shape) : result.subtract(shape));
    }
    return result ? result.toPolygons() : [];
  });
  const points = polygons.flat();
  if (!points.length) throw new Error('The drawing has nothing dark enough to print.');

  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [left, bottom] = [Math.min(...xs), Math.min(...ys)];
  const [wide, tall] = [Math.max(...xs) - left, Math.max(...ys) - bottom];

  const blockWidth = picas * PICA_MM;
  const artWidth = blockWidth - 2 * margin;
  if (!(artWidth > 0) || !(wide > 0) || !(tall > 0)) throw new Error('The margins leave no room for the drawing.');
  const scale = artWidth / wide;
  const artHeight = tall * scale;
  let blockDepth = artHeight + 2 * margin;
  if (wholePicas) blockDepth = Math.ceil(blockDepth / PICA_MM - 1e-6) * PICA_MM;

  const width = blockWidth + adjustWidth;
  const body = blockDepth + adjustBody;
  const offsetX = (width - artWidth) / 2;
  const offsetY = (body - artHeight) / 2;
  let contours = polygons.map((c) =>
    c.map(([x, y]) => [(x - left) * scale + offsetX, (y - bottom) * scale + offsetY]));

  if (invert) {
    // print the background of the drawing and leave the lines white
    contours = scoped((keep) => {
      const field = keep(keep(wasm.CrossSection.square([artWidth, artHeight]))
        .translate([offsetX, offsetY]));
      const drawing = keep(wasm.CrossSection.ofPolygons(contours, 'NonZero'));
      return keep(field.subtract(drawing)).toPolygons();
    });
    if (!contours.length) throw new Error('Inverted, this drawing has nothing left to print.');
  }

  const warnings = [];
  return { width, body, baseline: 0, contours, warnings, artWidth, artHeight };
}
