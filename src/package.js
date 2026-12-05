// The download: models, build plates or cutting sheets, a list and the settings.
import { zipSync, strToU8 } from '../vendor/fflate/browser.js';
import { packPlates } from './plate.js';
import { toStl } from './stl.js';
import { toSvg, toDxf } from './vector.js';

export function fileStem(char) {
  const code = 'U' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
  if (/[a-z]/.test(char)) return `${code}_lower_${char}`;
  if (/[A-Z]/.test(char)) return `${code}_cap_${char}`;
  if (/[0-9]/.test(char)) return `${code}_figure_${char}`;
  return code;
}

const pad = (i) => String(i + 1).padStart(2, '0');
const move = (polygons, dx, dy) => polygons.map((p) => p.map(([x, y]) => [x + dx, y + dy]));
const rectangle = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];

function arrange(items, size, gap) {
  return packPlates(
    items.map((item, i) => ({ id: i, width: item.width, depth: item.body, count: item.count })),
    size[0], size[1], gap);
}

function addPlates(files, folder, items, bed) {
  const fits = items.filter((item) => item.width <= bed[0] && item.body <= bed[1]);
  const plates = arrange(fits, bed, 3);
  plates.forEach((plate, i) => {
    files[`${folder}/plate_${pad(i)}.stl`] =
      toStl(plate.map(({ id, x, y }) => ({ positions: fits[id].positions, x, y })));
  });
  return {
    plates: plates.length,
    oversize: items.filter((item) => !fits.includes(item)).map((item) => item.label),
  };
}

/** Lay items out on stock sheets and write each as SVG and DXF. */
function addSheets(files, name, items, { sheet, gap, margin }, layersFor) {
  if (items.some((i) => i.width + 2 * margin > sheet[0] || i.body + 2 * margin > sheet[1])) {
    throw new Error('A block is larger than the sheet.');
  }
  const sheets = arrange(items, [sheet[0] - 2 * margin, sheet[1] - 2 * margin], gap);
  sheets.forEach((placed, i) => {
    const layers = layersFor(placed.map(({ id, x, y }) => ({ item: items[id], x: x + margin, y: y + margin })));
    files[`${name}_${pad(i)}.svg`] = strToU8(toSvg(sheet[0], sheet[1], layers));
    files[`${name}_${pad(i)}.dxf`] = strToU8(toDxf(layers));
  });
  return sheets.length;
}

/**
 * @param items   [{ stem, label, count, width, body, positions, outline?, cut? }]
 *                outline is the true face; cut is the face widened for the laser
 * @param record  settings to save with the files
 * @param options { method: 'print'|'laser'|'cnc', bed, sheet, gap }
 */
export function makeZip(items, record, { method = 'print', bed, sheet, gap = 2 }) {
  const wanted = items.filter((item) => item.count > 0);
  if (!wanted.length) throw new Error('Nothing to make: every quantity is zero.');

  const files = {};
  const folder = { print: 'sorts', laser: 'bases', cnc: 'models' }[method];
  for (const item of wanted) files[`${folder}/${item.stem}.stl`] = toStl([item]);

  let plates = 0;
  let sheets = 0;
  let oversize = [];
  if (method === 'print') {
    ({ plates, oversize } = addPlates(files, 'plates', wanted, bed));
  } else if (method === 'laser') {
    ({ plates, oversize } = addPlates(files, 'bases/plates', wanted, bed));
    const options = { sheet, gap, margin: 2 };
    sheets = addSheets(files, 'laser/faces', wanted, options, (placed) => [
      { name: 'cut', colour: 'red',
        polygons: placed.flatMap(({ item, x, y }) => move(item.cut, x, y)) },
    ]);
    // where each face belongs on its base
    addSheets(files, 'laser/placement', wanted, options, (placed) => [
      { name: 'block', colour: 'blue',
        polygons: placed.flatMap(({ item, x, y }) => move([rectangle(item.width, item.body)], x, y)) },
      { name: 'face', colour: 'black',
        polygons: placed.flatMap(({ item, x, y }) => move(item.outline, x, y)) },
    ]);
  } else {
    sheets = addSheets(files, 'cnc/layout', wanted, { sheet, gap, margin: gap }, (placed) => [
      { name: 'block', colour: 'blue',
        polygons: placed.flatMap(({ item, x, y }) => move([rectangle(item.width, item.body)], x, y)) },
      { name: 'face', colour: 'red',
        polygons: placed.flatMap(({ item, x, y }) => move(item.outline, x, y)) },
    ]);
  }

  const quote = (text) => `"${text.replace(/"/g, '""')}"`;
  const lines = ['item,file,quantity,width mm,body mm'];
  for (const item of wanted) {
    lines.push([quote(item.label), item.stem, item.count,
                item.width.toFixed(3), item.body.toFixed(3)].join(','));
  }
  files['list.csv'] = strToU8(lines.join('\n') + '\n');
  files['settings.json'] = strToU8(JSON.stringify(record, null, 2) + '\n');
  return { zip: zipSync(files, { level: 6 }), plates, sheets, oversize };
}
