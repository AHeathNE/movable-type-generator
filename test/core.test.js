import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from '../vendor/manifold/manifold.js';
import { unzipSync, zipSync, strFromU8, strToU8 } from '../vendor/fflate/browser.js';
import { loadFont } from '../src/font.js';
import { metrics, sortSpec, fitAll, REFERENCE } from '../src/layout.js';
import { buildSort, faceOutline, SORT_DEFAULTS } from '../src/sort.js';
import { parsePath, parseTransform, apply, shapePath, strokeContours } from '../src/svg.js';
import { composeArt, PICA_MM } from '../src/art.js';
import { spaceItems, leadItems } from '../src/spacing.js';
import { toSvg, toDxf } from '../src/vector.js';
import { readRecord } from '../src/settings.js';
import { makeZip } from '../src/package.js';
import { packPlates } from '../src/plate.js';
import { englishFount, forText } from '../src/quantity.js';
import { TYPE_HIGH_MM } from '../src/units.js';

const wasm = await Module();
wasm.setup();
const bytes = readFileSync(new URL('../fonts/DejaVuSerif.ttf', import.meta.url));
const font = loadFont(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const settings = { points: 48 };
const params = { ...SORT_DEFAULTS, height: TYPE_HIGH_MM, minFeature: 0.45 };
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);

function bounds(positions) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  positions.forEach((v, i) => {
    lo[i % 3] = Math.min(lo[i % 3], v);
    hi[i % 3] = Math.max(hi[i % 3], v);
  });
  return { lo, hi };
}

function openEdges(positions) {
  const balance = new Map();
  const key = (i) => `${positions[i]},${positions[i + 1]},${positions[i + 2]}`;
  for (let t = 0; t < positions.length; t += 9) {
    for (let e = 0; e < 3; e++) {
      const a = key(t + e * 3);
      const b = key(t + ((e + 1) % 3) * 3);
      const [k, sign] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
      balance.set(k, (balance.get(k) ?? 0) + sign);
    }
  }
  return [...balance.values()].filter(Boolean).length;
}

test('48 pt sorts match the dimensions of the test piece', () => {
  near(metrics(font, settings).body, 16.870, 0.001, 'body');
  near(metrics(font, settings).baseline, 3.900, 0.005, 'baseline');
  const widths = { H: 14.712, n: 10.865, o: 10.157, i: 5.395 };
  for (const [char, width] of Object.entries(widths)) {
    const spec = sortSpec(font, char, settings);
    const { positions } = buildSort(wasm, spec, params);
    const { lo, hi } = bounds(positions);
    near(hi[0] - lo[0], width, 0.002, `${char} width`);
    near(hi[1] - lo[1], 16.870, 0.002, `${char} body`);
    near(hi[2] - lo[2], 23.317, 0.002, `${char} height`);
    assert.equal(openEdges(positions), 0, `${char} is not closed`);
  }
});

test('the face is mirrored', () => {
  // L has its stem on the left as printed, so on the right of the type
  const spec = sortSpec(font, 'L', settings);
  const { positions } = buildSort(wasm, spec, params);
  const top = [];
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
    if (Math.abs(z - TYPE_HIGH_MM) < 1e-3 && y > spec.body * 0.8) top.push(x);
  }
  const mean = top.reduce((sum, x) => sum + x, 0) / top.length;
  assert.ok(mean > spec.width / 2, 'stem should be on the right');
});

test('every printable ASCII character builds a closed solid', () => {
  for (let code = 33; code < 127; code++) {
    const spec = sortSpec(font, String.fromCharCode(code), settings);
    assert.ok(!spec.skip, `${spec.char} skipped: ${spec.skip}`);
    const { positions } = buildSort(wasm, spec, params);
    assert.equal(openEdges(positions), 0, `${spec.char} is not closed`);
    near(bounds(positions).hi[2], TYPE_HIGH_MM, 0.002, `${spec.char} height`);
  }
});

test('fit all brings accented capitals inside the body', () => {
  const chars = 'ÅÉ|';
  assert.match(sortSpec(font, 'Å', settings).warnings.join(), /cut off/);
  const fitted = { points: 48, ...fitAll(font, 48, chars) };
  assert.ok(fitted.letterScale < 1);
  for (const char of chars + REFERENCE) {
    assert.doesNotMatch(sortSpec(font, char, fitted).warnings.join(), /cut off/, char);
  }
});

test('thin strokes are flagged for a coarse printer only', () => {
  const thin = (points, minFeature) =>
    buildSort(wasm, sortSpec(font, 'H', { points }), { ...params, minFeature }).thin.length;
  assert.equal(thin(48, 0.45), 0);
  assert.ok(thin(12, 0.45) > 0);
});

test('blank and missing characters are skipped with a reason', () => {
  assert.match(sortSpec(font, ' ', settings).skip, /blank/);
  assert.match(sortSpec(font, '\u{1F600}', settings).skip, /not in this font/);
});

test('quantities', () => {
  const fount = englishFount('Aaez.', 5, 15);
  assert.equal(fount.get('A'), 5);
  assert.equal(fount.get('a'), 15);
  assert.equal(fount.get('e'), 23);
  assert.equal(fount.get('z'), 2);
  assert.deepEqual([...forText('to to')], [['t', 2], ['o', 2]]);
});

test('plates hold every copy without overlap or overhang', () => {
  const plates = packPlates([{ id: 'a', width: 20, depth: 17, count: 40 }], 100, 60);
  assert.equal(plates.flat().length, 40);
  for (const plate of plates) {
    for (const [i, a] of plate.entries()) {
      assert.ok(a.x + 20 <= 100 && a.y + 17 <= 60);
      for (const b of plate.slice(i + 1)) {
        assert.ok(Math.abs(a.x - b.x) >= 23 || Math.abs(a.y - b.y) >= 20);
      }
    }
  }
});

// ---- download packages -----------------------------------------------------

function item(char, count = 2, p = params, kerf = 0.15) {
  const spec = sortSpec(font, char, settings);
  return {
    stem: char, label: char, count, width: spec.width, body: spec.body,
    positions: buildSort(wasm, spec, p).positions,
    outline: faceOutline(wasm, spec), cut: faceOutline(wasm, spec, kerf / 2),
  };
}
const options = { bed: [200, 200], sheet: [300, 200], gap: 2 };
const area = (polygons) => polygons.reduce((total, p) => total + p.reduce((sum, [x, y], i) => {
  const [nx, ny] = p[(i + 1) % p.length];
  return sum + (x * ny - nx * y) / 2;
}, 0), 0);

test('the print zip holds sorts, plates, a list and the settings', () => {
  const { zip, plates } = makeZip([item('a', 3)], settings, { ...options, method: 'print' });
  assert.equal(plates, 1);
  const files = unzipSync(zip);
  assert.deepEqual(Object.keys(files).sort(),
    ['list.csv', 'plates/plate_01.stl', 'settings.json', 'sorts/a.stl']);
  const single = files['sorts/a.stl'];
  const count = new DataView(single.buffer, single.byteOffset).getUint32(80, true);
  assert.equal(files['plates/plate_01.stl'].length, 84 + count * 3 * 50);
});

test('a block too big for the bed is left off the plates and reported', () => {
  const { plates, oversize } = makeZip([item('W', 1)], settings, { ...options, bed: [10, 10] });
  assert.equal(plates, 0);
  assert.deepEqual(oversize, ['W']);
});

test('the laser zip has full-size cutting sheets and shorter bases', () => {
  const base = buildSort(wasm, { ...sortSpec(font, 'o', settings), contours: [] },
    { ...params, height: TYPE_HIGH_MM - 3 });
  near(bounds(base.positions).hi[2], TYPE_HIGH_MM - 3, 0.002, 'base height');
  const { zip, sheets } = makeZip([item('o')], settings, { ...options, method: 'laser' });
  assert.equal(sheets, 1);
  const files = unzipSync(zip);
  for (const name of ['bases/o.stl', 'laser/faces_01.svg', 'laser/faces_01.dxf',
                      'laser/placement_01.svg', 'laser/placement_01.dxf']) {
    assert.ok(files[name], name);
  }
  assert.match(strFromU8(files['laser/faces_01.svg']), /width="300mm" height="200mm" viewBox="0 0 300 200"/);
  assert.equal(strFromU8(files['laser/faces_01.dxf']).match(/\nPOLYLINE\n/g).length, 4); // 2 copies of o
});

test('kerf widens the letter and narrows its counter', () => {
  const spec = sortSpec(font, 'o', settings);
  const [plain, cut] = [faceOutline(wasm, spec), faceOutline(wasm, spec, 0.1)];
  const sizes = (polygons) => polygons.map((p) => Math.abs(area([p]))).sort((a, b) => b - a);
  assert.ok(sizes(cut)[0] > sizes(plain)[0], 'outer edge grows');
  assert.ok(sizes(cut)[1] < sizes(plain)[1], 'counter shrinks');
});

test('the cnc zip has layouts with blocks and mirrored faces', () => {
  const files = unzipSync(makeZip([item('L', 1)], settings, { ...options, method: 'cnc' }).zip);
  assert.ok(files['models/L.stl']);
  const dxf = strFromU8(files['cnc/layout_01.dxf']);
  assert.match(dxf, /\n8\nblock\n/);
  assert.match(dxf, /\n8\nface\n/);
});

test('a router bit rounds inside corners, and a large one cannot get in at all', () => {
  const carve = (char, bit) => buildSort(wasm, sortSpec(font, char, settings), { ...params, bit });
  assert.equal(carve('e', 0).tight.length, 0);
  const fine = carve('H', 0.8);
  assert.ok(fine.tight.length > 0, 'H has inside corners');
  assert.equal(fine.blocked, false);
  assert.equal(carve('e', 3).blocked, true);
});

test('cutting files keep y the right way up', () => {
  const layers = [{ name: 'cut', colour: 'red', polygons: [[[1, 1], [3, 1], [1, 4]]] }];
  assert.match(toSvg(10, 10, layers), /M1 9L3 9L1 6Z/);
  assert.match(toDxf(layers), /VERTEX\n8\ncut\n10\n1\n20\n4\n/);
});

// ---- drawings ---------------------------------------------------------------

test('path data: relative commands, shorthand and several subpaths', () => {
  const paths = parsePath('m10 10h20v20h-20z M50,50 l5 0 0 5', 0.01);
  assert.deepEqual(paths[0], { points: [[10, 10], [30, 10], [30, 30], [10, 30]], closed: true });
  assert.deepEqual(paths[1], { points: [[50, 50], [55, 50], [55, 55]], closed: false });
  const curve = parsePath('M0 0C0 10 10 10 10 0S20-10 20 0Q25 5 30 0T40 0', 0.001)[0].points;
  assert.deepEqual(curve.at(-1), [40, 0]);
  near(Math.max(...curve.map((p) => p[1])), 7.5, 0.01, 'curve height');
  assert.throws(() => parsePath('M0 0 L oops', 0.1));
});

test('arcs and basic shapes have the right area', () => {
  const attributes = { cx: '0', cy: '0', r: '10', width: '20', height: '10', rx: '2' };
  const get = (name) => attributes[name];
  const circle = parsePath(shapePath('circle', get), 0.001)[0].points;
  near(Math.abs(area([circle])), Math.PI * 100, 0.2, 'circle');
  const rounded = parsePath(shapePath('rect', get), 0.001)[0].points;
  near(Math.abs(area([rounded])), 200 - (4 - Math.PI) * 4, 0.05, 'rounded rectangle');
  assert.equal(parsePath('M0 0a5 5 0 1110 0', 0.01)[0].points.length > 5, true, 'packed arc flags');
});

test('transforms apply left to right', () => {
  const m = parseTransform('translate(10,0) rotate(90) scale(2)');
  const [x, y] = apply(m, [1, 0]);
  near(x, 10, 1e-9, 'x');
  near(y, 2, 1e-9, 'y');
});

const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
const shape = (op, ...contours) => ({ op, rule: 'NonZero', contours });

test('a drawing becomes a block in whole picas, with white shapes cut out', () => {
  const shapes = [shape('add', square(0, 0, 100)), shape('subtract', square(25, 25, 50))];
  const spec = composeArt(wasm, shapes, { picas: 12, margin: 1 });
  near(spec.width, 12 * PICA_MM, 1e-6, 'width');
  near(spec.body, 12 * PICA_MM, 1e-6, 'depth');
  const side = 12 * PICA_MM - 2;
  near(Math.abs(area(spec.contours)), side * side * 0.75, 0.01, 'ink area');
  const inverted = composeArt(wasm, shapes, { picas: 12, margin: 1, invert: true });
  near(Math.abs(area(inverted.contours)), side * side * 0.25, 0.01, 'inverted area');
  const { positions } = buildSort(wasm, spec, params);
  assert.equal(openEdges(positions), 0);
});

test('a drawn line prints at its width', () => {
  const lines = strokeContours([{ points: [[0, 0], [100, 0]], closed: false }], 10);
  const spec = composeArt(wasm, [shape('add', ...lines)], { picas: 20, margin: 0, wholePicas: false });
  near(spec.artWidth / spec.artHeight, 11, 0.05, 'round ends add one width');
});

test('a drawing with nothing to print is refused', () => {
  assert.throws(() => composeArt(wasm, [shape('subtract', square(0, 0, 5))], { picas: 6 }), /nothing/);
});

// ---- spacing and leads -------------------------------------------------------

test('48 pt spaces and quads are fractions of the body', () => {
  const items = spaceItems({ ...SORT_DEFAULTS, points: 48, height: 20.32 });
  const width = Object.fromEntries(items.map((i) => [i.id, i.spec.width]));
  near(width.emquad, 16.870, 0.001, 'em');
  near(width.enquad, 8.435, 0.001, 'en');
  near(width.space3, 5.623, 0.001, '3-to-em');
  near(width.quad3, 50.610, 0.001, '3-em');
  const { spec, params: p } = items[0];
  const { positions } = buildSort(wasm, spec, p);
  const { lo, hi } = bounds(positions);
  near(hi[2] - lo[2], 20.32, 0.002, 'height');
  assert.equal(openEdges(positions), 0);
});

test('leads lie flat, so their thickness is the printed height', () => {
  const [two] = leadItems({ thicknesses: [2], picas: 20, count: 4, height: 20.32 });
  const { lo, hi } = bounds(buildSort(wasm, two.spec, two.params).positions);
  near(hi[0] - lo[0], 20 * PICA_MM, 0.002, 'length');
  near(hi[1] - lo[1], 20.32, 0.002, 'height');
  near(hi[2] - lo[2], 0.703, 0.002, 'thickness');
});

// ---- saved settings ----------------------------------------------------------

test('settings load from the file or from the zip around it', async () => {
  const record = { app: 'movable-type-generator', version: 2, controls: { points: '36' } };
  const json = strToU8(JSON.stringify(record));
  assert.deepEqual(await readRecord(new File([json], 'settings.json')), record);
  const zip = zipSync({ 'settings.json': json });
  assert.deepEqual(await readRecord(new File([zip], 'x.zip')), record);
  await assert.rejects(readRecord(new File(['{"a":1}'], 'other.json')), /not a settings file from this app/);
  await assert.rejects(readRecord(new File(['nonsense'], 'bad.json')), /not a settings file/);
});
