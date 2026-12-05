import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from '../vendor/manifold/manifold.js';
import { unzipSync } from '../vendor/fflate/browser.js';
import { loadFont } from '../src/font.js';
import { metrics, sortSpec, fitAll, REFERENCE } from '../src/layout.js';
import { buildSort, SORT_DEFAULTS } from '../src/sort.js';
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

test('the zip holds sorts, plates, a list and the settings', () => {
  const spec = sortSpec(font, 'a', settings);
  const sorts = new Map([['a', { ...buildSort(wasm, spec, params), width: spec.width, body: spec.body }]]);
  const { zip, plates } = makeZip(sorts, new Map([['a', 3]]), settings, [200, 200]);
  assert.equal(plates, 1);
  const files = unzipSync(zip);
  assert.deepEqual(Object.keys(files).sort(),
    ['plates/plate_01.stl', 'settings.json', 'sorts.csv', 'sorts/U0061_lower_a.stl']);
  const single = files['sorts/U0061_lower_a.stl'];
  const count = new DataView(single.buffer, single.byteOffset).getUint32(80, true);
  assert.equal(files['plates/plate_01.stl'].length, 84 + count * 3 * 50);
});
