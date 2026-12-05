// The page: reads the controls, lays out the sorts, and asks the worker for solids.
import { loadFont } from './font.js';
import { metrics, sortSpec, fitAll } from './layout.js';
import { SORT_DEFAULTS } from './sort.js';
import { sameOfEach, forText, englishFount } from './quantity.js';
import { fileStem } from './package.js';
import { STANDARD_SIZES, INCH_MM } from './units.js';
import { createView } from './view3d.js';

const SETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  figures: '0123456789',
  points: '.,:;!?\'"-()&’‘“”—',
  ligatures: 'ﬀﬁﬂﬃﬄ',
};
const PRINTERS = {
  fdm04: { minFeature: 0.45, bedX: 220, bedY: 220, family: 'filament' },
  fdm02: { minFeature: 0.25, bedX: 220, bedY: 220, family: 'filament' },
  resin: { minFeature: 0.15, bedX: 130, bedY: 80, family: 'resin' },
};
const SAVED = ['printer', 'minFeature', 'bedX', 'bedY', 'adjustWidth', 'adjustBody', 'adjustHeight', 'typeHigh'];
const STORE = 'movable-type-printer';

const $ = (id) => document.getElementById(id);
const view = createView($('view3d'));
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

let font = null;
let fontFileName = '';
let layout = null;             // current settings and the sorts they give
let selected = 'H';
let job = 0;
let exporting = false;
let zipName = '';
const overrides = new Map();   // quantities typed onto individual cards
const thin = new Map();        // char -> thin areas, once built
const failed = new Map();
const cards = new Map();

// ---- reading the controls -------------------------------------------------

function number(id, fallback) {
  const input = $(id);
  const value = input.value.trim() === '' ? NaN : Number(input.value);
  if (!Number.isFinite(value)) return fallback;
  const min = input.min === '' ? -Infinity : Number(input.min);
  const max = input.max === '' ? Infinity : Number(input.max);
  return Math.min(max, Math.max(min, value));
}

function wantedChars() {
  if ($('mode').value === 'text') return [...forText($('text').value).keys()];
  const ticked = [...$('characters').querySelectorAll('input[type=checkbox]:checked')];
  const text = ticked.map((box) => SETS[box.value]).join('') + $('extra').value.replace(/\s/g, '');
  return [...new Set(text)];
}

function quantities(chars) {
  const mode = $('mode').value;
  const counts = mode === 'text' ? forText($('text').value)
    : mode === 'english' ? englishFount(chars, number('capitals', 5), number('lowercase', 15))
    : sameOfEach(chars, Math.round(number('each', 1)));
  for (const [char, n] of overrides) if (counts.has(char)) counts.set(char, n);
  return counts;
}

function readSettings() {
  const letter = number('letterScale', null);
  const settings = {
    points: number('points', 48),
    letterScale: letter === null ? null : letter / 100,
    baselineShift: number('baselineShift', 0),
    adjustWidth: number('adjustWidth', 0),
    adjustBody: number('adjustBody', 0),
  };
  const params = {
    ...SORT_DEFAULTS,
    height: number('typeHigh', 0.918) * INCH_MM + number('adjustHeight', 0),
    relief: number('relief', SORT_DEFAULTS.relief),
    draft: number('draft', SORT_DEFAULTS.draft),
    footChamfer: number('footChamfer', SORT_DEFAULTS.footChamfer),
    nick: $('nick').checked,
    minFeature: number('minFeature', 0),
  };
  return { settings, params };
}

// ---- layout ---------------------------------------------------------------

function update() {
  if (!font) return;
  showError('');
  const { settings, params } = readSettings();
  const m = metrics(font, settings);
  const chars = wantedChars();
  const sorts = new Map();
  const skipped = new Map();
  for (const char of chars) {
    const spec = sortSpec(font, char, settings, m);
    if (spec.skip) skipped.set(char, spec.skip);
    else sorts.set(char, spec);
  }
  const key = JSON.stringify([fontFileName, font.name, settings, params]);
  const changed = layout?.key !== key;
  if (changed) {
    thin.clear();
    failed.clear();
  }
  layout = { key, settings, params, metrics: m, sorts, skipped, counts: quantities(chars) };
  if (!sorts.has(selected)) selected = sorts.has('H') ? 'H' : sorts.keys().next().value;

  showSizeNotes();
  drawGrid();
  drawProof();
  showSelected();
  startBuild();
  showStatus();
}

let timer = 0;
const updateSoon = () => {
  clearTimeout(timer);
  timer = setTimeout(update, 250);
};

const keyFor = (char) => `${layout.key}|${char}`;

function startBuild() {
  if (exporting) return;
  const items = [...layout.sorts.values()]
    .filter((spec) => !thin.has(spec.char))
    .map((spec) => ({ key: keyFor(spec.char), spec }));
  worker.postMessage({ type: 'build', job: ++job, items, params: layout.params });
}

// ---- drawing --------------------------------------------------------------

function prepare(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  return { context, width, height, colour: getComputedStyle(document.body) };
}

function tracePolygons(context, polygons, x, y, scale, spec, mirrored) {
  context.beginPath();
  for (const polygon of polygons) {
    polygon.forEach(([px, py], i) => {
      const across = x + (mirrored ? spec.width - px : px) * scale;
      const down = y + (spec.body - py) * scale;
      if (i) context.lineTo(across, down);
      else context.moveTo(across, down);
    });
    context.closePath();
  }
}

function drawSort(canvas, spec, mirrored, detail) {
  const { context, width, height, colour } = prepare(canvas);
  const scale = Math.min((width - 4) / spec.width, (height - 4) / spec.body);
  const x = (width - spec.width * scale) / 2;
  const y = (height - spec.body * scale) / 2;

  context.strokeStyle = colour.getPropertyValue('--line');
  context.strokeRect(x, y, spec.width * scale, spec.body * scale);
  context.fillStyle = colour.color;
  tracePolygons(context, spec.contours, x, y, scale, spec, mirrored);
  context.fill('nonzero');

  if (detail) {
    const base = y + (spec.body - spec.baseline) * scale;
    context.strokeStyle = colour.getPropertyValue('--accent');
    context.beginPath();
    context.moveTo(x, base);
    context.lineTo(x + spec.width * scale, base);
    context.stroke();
  }
  const weak = thin.get(spec.char);
  if (weak?.length) {
    context.fillStyle = colour.getPropertyValue('--accent');
    tracePolygons(context, weak, x, y, scale, spec, mirrored);
    context.fill('nonzero');
  }
}

function drawProof() {
  const { context, width, height, colour } = prepare($('proof'));
  const { settings, metrics: m } = layout;
  const line = [...$('proofText').value].map((char) => {
    if (/\s/.test(char)) return { width: m.body / 3 };          // a 3-to-em space
    const spec = sortSpec(font, char, settings, m);
    return spec.skip ? { width: m.body / 2, missing: true } : spec;
  });
  const total = line.reduce((sum, sort) => sum + sort.width, 0);
  if (!total) return;
  const scale = Math.min((height - 8) / m.body, (width - 8) / total);
  const y = (height - m.body * scale) / 2;
  let x = 4;
  context.fillStyle = colour.color;
  for (const sort of line) {
    if (sort.contours) {
      tracePolygons(context, sort.contours, x, y, scale, sort, false);
      context.fill('nonzero');
    } else if (sort.missing) {
      context.strokeStyle = colour.getPropertyValue('--accent');
      context.strokeRect(x + 1, y, sort.width * scale - 2, m.body * scale);
    }
    x += sort.width * scale;
  }
}

function drawGrid() {
  const grid = $('grid');
  grid.textContent = '';
  cards.clear();
  for (const [char, spec] of layout.sorts) {
    const card = document.createElement('div');
    card.className = 'card';
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `Inspect ${char}`);
    const canvas = document.createElement('canvas');
    button.append(canvas);
    button.addEventListener('click', () => select(char));
    const count = document.createElement('input');
    count.type = 'number';
    count.min = 0;
    count.max = 500;
    count.value = layout.counts.get(char) ?? 0;
    count.setAttribute('aria-label', `Quantity of ${char}`);
    count.addEventListener('change', () => {
      const n = Math.min(500, Math.max(0, Math.round(Number(count.value) || 0)));
      count.value = n;
      overrides.set(char, n);
      layout.counts.set(char, n);
      showStatus();
    });
    card.append(button, count);
    grid.append(card);
    cards.set(char, { card, canvas, spec });
  }
  for (const char of cards.keys()) paintCard(char);
}

function paintCard(char) {
  const { card, canvas, spec } = cards.get(char);
  drawSort(canvas, spec, $('mirrored').checked, false);
  const notes = notesFor(spec);
  card.classList.toggle('flagged', notes.length > 0);
  card.classList.toggle('selected', char === selected);
  card.title = [`${char}  ${spec.width.toFixed(3)} mm wide`, ...notes].join('\n');
}

function notesFor(spec) {
  const notes = [...spec.warnings];
  if (thin.get(spec.char)?.length) notes.push('has lines thinner than your printer can make (red)');
  if (failed.has(spec.char)) notes.push(`could not be built: ${failed.get(spec.char)}`);
  return notes;
}

function select(char) {
  const old = selected;
  selected = char;
  if (cards.has(old)) paintCard(old);
  paintCard(char);
  showSelected();
}

function showSelected() {
  const spec = layout.sorts.get(selected);
  $('selectedName').textContent = spec ? selected : '';
  if (!spec) {
    view.clear();
    prepare($('face'));
    $('selectedNote').textContent = '';
    return;
  }
  drawSort($('face'), spec, true, true);
  $('selectedNote').textContent = [
    `Mirrored, as cut. Set width ${spec.width.toFixed(3)} mm, body ${spec.body.toFixed(3)} mm.`,
    ...notesFor(spec),
  ].join(' ');
  worker.postMessage({ type: 'mesh', key: keyFor(selected), spec, params: layout.params });
}

function showSizeNotes() {
  const { settings, params, metrics: m } = layout;
  $('sizeNote').textContent =
    `Body ${m.body.toFixed(3)} mm. Type high ${params.height.toFixed(3)} mm. ` +
    `Letters at ${(m.letterScale * 100).toFixed(2)}% of the font's size.`;
  const resin = PRINTERS[$('printer').value].family === 'resin';
  const warning = settings.points < 14 ? 'Probably too small to print in plastic.'
    : settings.points < 36 && !resin ? 'Doubtful on a filament printer. Resin is more likely to work.' : '';
  $('sizeWarn').textContent = warning;
  $('sizeWarn').hidden = !warning;
  for (const chip of $('sizeChips').children) {
    chip.setAttribute('aria-pressed', String(Number(chip.textContent) === settings.points));
  }
}

function showStatus() {
  const { sorts, skipped, counts } = layout;
  const done = [...sorts.keys()].filter((c) => thin.has(c) || failed.has(c)).length;
  const total = [...sorts.keys()].reduce((sum, c) => sum + (counts.get(c) ?? 0), 0);
  const kinds = [...sorts.keys()].filter((c) => counts.get(c) > 0).length;
  if (!exporting) {
    $('status').textContent = done < sorts.size
      ? `Checking sorts: ${done} of ${sorts.size}…` : `${sorts.size} sorts ready.`;
    $('summary').textContent = `${kinds} characters, ${total} pieces of type`;
    $('download').disabled = !total;
  }

  const list = $('warnings');
  list.textContent = '';
  const add = (text) => {
    const item = document.createElement('li');
    item.textContent = text;
    list.append(item);
  };
  const groups = new Map();
  for (const [char, why] of skipped) groups.set(why, [...(groups.get(why) ?? []), char]);
  for (const [why, chars] of groups) add(`Left out, ${why}: ${chars.join(' ')}`);
  const flagged = (test) => [...sorts.values()].filter(test).map((s) => s.char);
  for (const [label, chars] of [
    ['Cut off at top or bottom (use "Fit all characters" under Shape)',
      flagged((s) => s.warnings.some((w) => w.startsWith('cut off')))],
    ['Widened to hold an overhang', flagged((s) => s.warnings.some((w) => w.startsWith('widened')))],
    ['Narrow and possibly fragile', flagged((s) => s.warnings.some((w) => w.startsWith('only')))],
    ['Lines too thin for this printer', flagged((s) => thin.get(s.char)?.length)],
    ['Could not be built', flagged((s) => failed.has(s.char))],
  ]) {
    if (chars.length) add(`${label}: ${chars.join(' ')}`);
  }
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

// ---- download -------------------------------------------------------------

function download() {
  clearTimeout(timer);
  update();
  const { settings, params, metrics: m, sorts, counts } = layout;
  const items = [...sorts.values()]
    .map((spec) => ({ key: keyFor(spec.char), spec, count: counts.get(spec.char) ?? 0 }))
    .filter((item) => item.count > 0 && !failed.has(item.spec.char));
  if (!items.length) return;
  exporting = true;
  job++;
  const slug = font.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'type';
  zipName = `${slug}_${settings.points}pt.zip`;
  $('download').disabled = true;
  $('summary').textContent = 'Building…';
  const record = {
    font: font.name,
    fontFile: fontFileName,
    ...settings,
    letterScale: m.letterScale,
    bodyMm: m.body,
    baselineMm: m.baseline,
    typeHeightMm: params.height,
    reliefMm: params.relief,
    sideSlopeDegrees: params.draft,
    footBevelMm: params.footChamfer,
    nick: params.nick,
    printer: $('printer').value,
    files: Object.fromEntries(items.map((i) => [fileStem(i.spec.char), i.spec.char])),
  };
  worker.postMessage({
    type: 'export', items, params, record,
    bed: [number('bedX', 220), number('bedY', 220)],
  });
}

function save(bytes, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function finishExport() {
  exporting = false;
  startBuild();
  showStatus();
}

// ---- worker replies -------------------------------------------------------

worker.onmessage = ({ data }) => {
  const current = () => data.key.startsWith(`${layout.key}|`);
  const charOf = () => data.key.slice(layout.key.length + 1);
  if (data.type === 'built' || data.type === 'failed') {
    if (!current()) return;
    const char = charOf();
    if (data.type === 'built') thin.set(char, data.thin);
    else failed.set(char, data.message);
    if (cards.has(char)) paintCard(char);
    showStatus();
  } else if (data.type === 'mesh') {
    if (!current() || charOf() !== selected) return;
    thin.set(selected, data.thin);
    view.show(data.positions, `${selected}|${layout.settings.points}`);
    const spec = layout.sorts.get(selected);
    drawSort($('face'), spec, true, true);
  } else if (data.type === 'progress') {
    $('summary').textContent = `Building ${data.done} of ${data.total}…`;
  } else if (data.type === 'zip') {
    save(data.zip, zipName);
    finishExport();
    $('summary').textContent += `. Downloaded, ${data.plates} build plate${data.plates > 1 ? 's' : ''}.`;
  } else if (data.type === 'error') {
    showError(`Could not ${data.during === 'export' ? 'make the download' : 'build'}: ${data.message}`);
    if (data.during === 'export') finishExport();
  }
};
worker.onerror = () => showError('The 3D builder failed to start. Try a current version of your browser.');

// ---- start ----------------------------------------------------------------

async function useFont(getBytes, name) {
  try {
    const next = loadFont(await getBytes());
    font = next;
    fontFileName = name;
    // a fit belongs to the font it was worked out for
    $('letterScale').value = '';
    $('baselineShift').value = 0;
    overrides.clear();
    layout = null;
    $('fontName').textContent = `${font.name} (${name})`;
    update();
  } catch (error) {
    showError(`Could not read that font. ${error.message}`);
  }
}

function applyPrinter() {
  const printer = PRINTERS[$('printer').value];
  for (const id of ['minFeature', 'bedX', 'bedY']) $(id).value = printer[id];
}

function showMode() {
  const mode = $('mode').value;
  for (const element of document.querySelectorAll('[data-mode]')) {
    element.hidden = element.dataset.mode !== mode;
  }
  $('characters').hidden = mode === 'text';
}

function remember() {
  try {
    localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(SAVED.map((id) => [id, $(id).value]))));
  } catch { /* storage can be turned off */ }
}

function restore() {
  applyPrinter();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    for (const id of SAVED) if (typeof saved[id] === 'string') $(id).value = saved[id];
  } catch { /* ignore a damaged or unavailable store */ }
}

for (const size of STANDARD_SIZES) {
  const option = document.createElement('option');
  option.value = size;
  $('sizes').append(option);
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.textContent = size;
  chip.addEventListener('click', () => { $('points').value = size; update(); });
  $('sizeChips').append(chip);
}

restore();
showMode();

$('controls').addEventListener('submit', (event) => event.preventDefault());
$('controls').addEventListener('input', (event) => {
  const { id } = event.target;
  if (id === 'fontFile') return;
  if (id === 'printer') applyPrinter();
  if (id === 'mode') showMode();
  if (['mode', 'each', 'capitals', 'lowercase', 'text'].includes(id)) overrides.clear();
  if (SAVED.includes(id)) remember();
  updateSoon();
});
$('fontFile').addEventListener('change', () => {
  const file = $('fontFile').files[0];
  if (file) useFont(() => file.arrayBuffer(), file.name);
});
$('fit').addEventListener('click', () => {
  if (!font) return;
  const fitted = fitAll(font, number('points', 48), wantedChars().join(''));
  $('letterScale').value = (fitted.letterScale * 100).toFixed(2);
  $('baselineShift').value = fitted.baselineShift.toFixed(3);
  update();
});
$('unfit').addEventListener('click', () => {
  $('letterScale').value = '';
  $('baselineShift').value = 0;
  update();
});
$('proofText').addEventListener('input', () => layout && drawProof());
$('mirrored').addEventListener('change', () => { for (const char of cards.keys()) paintCard(char); });
$('download').addEventListener('click', download);
window.addEventListener('resize', updateSoon);

useFont(async () => {
  const response = await fetch('fonts/DejaVuSerif.ttf');
  if (!response.ok) throw new Error('The sample font is missing.');
  return response.arrayBuffer();
}, 'DejaVuSerif.ttf');
