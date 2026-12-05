// The download: one STL per sort, the filled build plates and a record of settings.
import { zipSync, strToU8 } from '../vendor/fflate/browser.js';
import { packPlates } from './plate.js';
import { toStl } from './stl.js';

export function fileStem(char) {
  const code = 'U' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
  if (/[a-z]/.test(char)) return `${code}_lower_${char}`;
  if (/[A-Z]/.test(char)) return `${code}_cap_${char}`;
  if (/[0-9]/.test(char)) return `${code}_figure_${char}`;
  return code;
}

/**
 * @param sorts   Map char -> { positions, width, body }
 * @param counts  Map char -> number wanted
 * @param record  settings to save with the files
 */
export function makeZip(sorts, counts, record, bed) {
  const wanted = [...counts].filter(([char, n]) => n > 0 && sorts.has(char));
  if (!wanted.length) throw new Error('Nothing to make: every quantity is zero.');

  const files = {};
  const lines = ['character,code,quantity,set width mm,body mm'];
  for (const [char, count] of wanted) {
    const sort = sorts.get(char);
    files[`sorts/${fileStem(char)}.stl`] = toStl([sort]);
    const quoted = `"${char.replace(/"/g, '""')}"`;
    lines.push([quoted, fileStem(char).split('_')[0], count,
                sort.width.toFixed(3), sort.body.toFixed(3)].join(','));
  }

  const plates = packPlates(
    wanted.map(([char, count]) =>
      ({ id: char, width: sorts.get(char).width, depth: sorts.get(char).body, count })),
    bed[0], bed[1]);
  plates.forEach((plate, i) => {
    files[`plates/plate_${String(i + 1).padStart(2, '0')}.stl`] =
      toStl(plate.map(({ id, x, y }) => ({ positions: sorts.get(id).positions, x, y })));
  });

  files['sorts.csv'] = strToU8(lines.join('\n') + '\n');
  files['settings.json'] = strToU8(JSON.stringify(record, null, 2) + '\n');
  return { zip: zipSync(files, { level: 6 }), plates: plates.length };
}
