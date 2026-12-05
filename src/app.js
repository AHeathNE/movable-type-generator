// The page: reads the controls, lays out the blocks, and asks the worker for solids.
//
// Each tab produces a list of "items" (a sort, a space, a lead, an illustration
// block). The grid, previews and download treat them all alike.
import { loadFont } from './font.js';
import { metrics, sortSpec, fitAll } from './layout.js';
import { SORT_DEFAULTS } from './sort.js';
import { sameOfEach, forText, englishFount } from './quantity.js';
import { fileStem } from './package.js';
import { STANDARD_SIZES, INCH_MM } from './units.js';
import { spaceItems, leadItems, spacingHeight, LEADS, SPACING_HIGH_IN } from './spacing.js';
import { readSvg } from './svg.js';
import { PICA_MM } from './art.js';
import { prepare, fillPolygons, drawBlock } from './draw.js';
import * as store from './settings.js';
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
// remembered between visits: facts about the user's own equipment
const SAVED = ['printer', 'minFeature', 'bedX', 'bedY', 'adjustWidth', 'adjustBody', 'adjustHeight',
               'typeHigh', 'spacingHigh', 'faceSheet', 'kerf', 'laserMin', 'bit', 'stockW', 'stockH'];
const STORE = 'movable-type-printer';

const $ = (id) => document.getElementById(id);
const form = $('controls');
const view = createView($('view3d'));
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

let font = null;
let fontFileName = '';
let fontSerial = 0;
let savedFit = null;           // fit values waiting for their font to be loaded
let art = null;                // { name, shapes, notes, serial }
let artBlock = null;           // { key, spec } or { key, error }
let artRequest = { number: 0, key: '' };
let layout = null;             // what is on screen now
let selected = '';
let job = 0;
let exporting = false;
let zipName = '';
const overrides = new Map();   // quantities typed onto individual cards
const weak = new Map();        // item id -> { thin, tight, blocked }, once built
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

const tab = () => form.querySelector('input[name=tab]:checked').value;
const method = () => (tab() === 'spacing' ? 'print' : $('method').value);

function wantedChars() {
  if ($('mode').value === 'text') return [...forText($('text').value).keys()];
  const ticked = [...$('characters').querySelectorAll('input[type=checkbox]:checked')];
  const text = ticked.map((box) => SETS[box.value]).join('') + $('extra').value.replace(/\s/g, '');
  return [...new Set(text)];
}

function quantities(chars) {
  const mode = $('mode').value;
  return mode === 'text' ? forText($('text').value)
    : mode === 'english' ? englishFount(chars, number('capitals', 5), number('lowercase', 15))
    : sameOfEach(chars, Math.round(number('each', 1)));
}

function readSettings() {
  const letter = number('letterScale', null);
  return {
    points: number('points', 48),
    letterScale: letter === null ? null : letter / 100,
    baselineShift: number('baselineShift', 0),
    adjustWidth: number('adjustWidth', 0),
    adjustBody: number('adjustBody', 0),
  };
}

const typeHigh = () => number('typeHigh', 0.918) * INCH_MM + number('adjustHeight', 0);

/** Shape of a block with a face on it, for the chosen way of making it. */
function faceParams() {
  const how = method();
  return {
    ...SORT_DEFAULTS,
    height: typeHigh(),
    relief: how === 'laser' ? number('faceSheet', 3) : number('relief', SORT_DEFAULTS.relief),
    draft: how === 'laser' ? 0 : number('draft', SORT_DEFAULTS.draft),
    footChamfer: number('footChamfer', SORT_DEFAULTS.footChamfer),
    nick: $('nick').checked,
    minFeature: how === 'print' ? number('minFeature', 0) : how === 'laser' ? number('laserMin', 0) : 0,
    bit: how === 'cnc' ? number('bit', 0) : 0,
  };
}

// ---- the three kinds of item ----------------------------------------------

function typeItems() {
  if (!font) return { items: [], skipped: new Map(), message: 'Loading the font…' };
  const settings = readSettings();
  const m = metrics(font, settings);
  const params = faceParams();
  const chars = wantedChars();
  const counts = quantities(chars);
  const skipped = new Map();
  const items = [];
  for (const char of chars) {
    const spec = sortSpec(font, char, settings, m);
    if (spec.skip) skipped.set(char, spec.skip);
    else {
      items.push({ id: char, label: char, stem: fileStem(char), spec, params, count: counts.get(char) ?? 0 });
    }
  }
  return { items, skipped, settings, metrics: m, source: [fontSerial, settings] };
}

function spacingItems() {
  const points = number('points', 48);
  const height = spacingHeight(number('spacingHigh', SPACING_HIGH_IN)) + number('adjustHeight', 0);
  const spaces = spaceItems({
    ...SORT_DEFAULTS,
    points,
    height,
    footChamfer: number('footChamfer', SORT_DEFAULTS.footChamfer),
    nick: $('nick').checked,
    adjustWidth: number('adjustWidth', 0),
    adjustBody: number('adjustBody', 0),
  });
  const leads = leadItems({
    thicknesses: LEADS.filter((t) => $(`lead${t}`).checked),
    picas: Math.round(number('leadPicas', 20)),
    count: Math.round(number('leadCount', 10)),
    height: spacingHeight(number('spacingHigh', SPACING_HIGH_IN)),
  });
  const items = [...spaces, ...leads];
  // every dimension, so that any change rebuilds the previews
  const source = items.map((i) => [i.id, i.spec.width, i.spec.body, i.params]);
  return { items, skipped: new Map(), source };
}

function artOptions() {
  return {
    picas: number('artPicas', 24),
    margin: number('artMargin', 1),
    wholePicas: $('wholePicas').checked,
    invert: $('invert').checked,
    adjustWidth: number('adjustWidth', 0),
    adjustBody: number('adjustBody', 0),
  };
}

function artItems() {
  const none = (message) => ({ items: [], skipped: new Map(), message });
  if (!art) return none('Choose an SVG drawing.');
  const options = artOptions();
  const key = JSON.stringify([art.serial, options]);
  if (artBlock?.key !== key) {
    if (artRequest.key !== key) {
      artRequest = { number: artRequest.number + 1, key };
      worker.postMessage({ type: 'art', request: artRequest.number, shapes: art.shapes, options });
    }
    return none('Reading the drawing…');
  }
  if (artBlock.error) return none(artBlock.error);
  const stem = art.name.replace(/\.svg$/i, '').replace(/[^A-Za-z0-9]+/g, '-') || 'block';
  const item = {
    id: 'art', label: art.name, stem, spec: artBlock.spec, params: faceParams(),
    count: Math.round(number('artCount', 1)),
  };
  return { items: [item], skipped: new Map(), source: [art.serial, options] };
}

// ---- layout ---------------------------------------------------------------

function showControls() {
  const now = { tab: tab(), method: method(), mode: $('mode').value };
  for (const element of document.querySelectorAll('[data-tab], [data-method], [data-mode]')) {
    element.hidden = Object.entries(now).some(([name, value]) =>
      element.dataset[name] && !element.dataset[name].split(' ').includes(value));
  }
  if (now.mode === 'text') $('characters').hidden = true;
}

function update() {
  showError('');
  showControls();
  const kind = tab();
  const made = { type: typeItems, spacing: spacingItems, art: artItems }[kind]();
  for (const item of made.items) {
    item.count = overrides.get(`${kind}:${item.id}`) ?? item.count;
  }
  const key = JSON.stringify([kind, method(), made.source, made.items[0]?.params]);
  if (layout?.key !== key) {
    weak.clear();
    failed.clear();
  }
  layout = { ...made, key, kind, method: method(), items: new Map(made.items.map((i) => [i.id, i])) };
  if (!layout.items.has(selected)) {
    selected = layout.items.has('H') ? 'H' : layout.items.keys().next().value ?? '';
  }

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

const keyFor = (id) => `${layout.key}|${id}`;
const work = (item) => ({ key: keyFor(item.id), spec: item.spec, params: item.params });

function startBuild() {
  if (exporting) return;
  const items = [...layout.items.values()].filter((item) => !weak.has(item.id)).map(work);
  worker.postMessage({ type: 'build', job: ++job, layout: layout.key, items });
}

// ---- drawing --------------------------------------------------------------

function marksFor(id) {
  const found = weak.get(id);
  return found ? [...found.thin, ...found.tight] : [];
}

function drawProof() {
  if (layout.kind === 'art') {
    const item = layout.items.get('art');
    if (item) drawBlock($('artProof'), item.spec);
    else prepare($('artProof'));
    return;
  }
  if (layout.kind !== 'type' || !font) return;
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
      fillPolygons(context, sort.contours, x, y, scale, sort, false);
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
  grid.classList.toggle('wide', layout.kind !== 'type');
  cards.clear();
  for (const item of layout.items.values()) {
    const card = document.createElement('div');
    card.className = 'card';
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `Inspect ${item.label}`);
    const canvas = document.createElement('canvas');
    button.append(canvas);
    if (layout.kind !== 'type') {
      const caption = document.createElement('span');
      caption.textContent = item.label;
      button.append(caption);
    }
    button.addEventListener('click', () => select(item.id));
    const count = document.createElement('input');
    count.type = 'number';
    count.min = 0;
    count.max = 500;
    count.value = item.count;
    count.setAttribute('aria-label', `Quantity of ${item.label}`);
    count.addEventListener('change', () => {
      item.count = Math.min(500, Math.max(0, Math.round(Number(count.value) || 0)));
      count.value = item.count;
      overrides.set(`${layout.kind}:${item.id}`, item.count);
      showStatus();
    });
    card.append(button, count);
    grid.append(card);
    cards.set(item.id, { card, canvas, item });
  }
  for (const id of cards.keys()) paintCard(id);
}

function paintCard(id) {
  const { card, canvas, item } = cards.get(id);
  drawBlock(canvas, item.spec, { mirrored: $('mirrored').checked, marks: marksFor(id) });
  const notes = notesFor(item);
  // rounded corners are expected in carving, so they alone do not flag a card
  card.classList.toggle('flagged', notes.some((note) => !note.startsWith('inside corners')));
  card.classList.toggle('selected', id === selected);
  card.title = [`${item.label}  ${item.spec.width.toFixed(3)} mm wide`, ...notes].join('\n');
}

function notesFor(item) {
  const notes = [...item.spec.warnings];
  const found = weak.get(item.id);
  if (found?.thin.length) {
    notes.push(layout.method === 'laser'
      ? 'has parts too fine to cut safely (red)'
      : 'has lines thinner than your printer can make (red)');
  }
  if (found?.blocked) notes.push('has places the bit cannot reach, which will stay standing (red)');
  else if (found?.tight.length) notes.push('inside corners will be rounded by the bit (red)');
  if (failed.has(item.id)) notes.push(`could not be built: ${failed.get(item.id)}`);
  return notes;
}

function select(id) {
  const old = selected;
  selected = id;
  if (cards.has(old)) paintCard(old);
  paintCard(id);
  showSelected();
}

function drawFace(item) {
  drawBlock($('face'), item.spec, { mirrored: true, baseline: true, marks: marksFor(item.id) });
}

function showSelected() {
  const item = layout.items.get(selected);
  $('selectedName').textContent = item && layout.kind === 'type' ? item.label : '';
  if (!item) {
    view.clear();
    prepare($('face'));
    $('selectedNote').textContent = '';
    return;
  }
  drawFace(item);
  showNote(item);
  worker.postMessage({ type: 'mesh', layout: layout.key, item: work(item) });
}

function showNote(item) {
  const { spec, params } = item;
  const size = layout.kind === 'spacing' && spec.thickness
    ? `Length ${spec.width.toFixed(3)} mm, height ${spec.body.toFixed(3)} mm, thickness ` +
      `${spec.thickness.toFixed(3)} mm. Print lying flat, as shown.`
    : `Set width ${spec.width.toFixed(3)} mm, body ${spec.body.toFixed(3)} mm, ` +
      `height ${params.height.toFixed(3)} mm.`;
  const glued = layout.method === 'laser'
    ? `Base ${(params.height - params.relief).toFixed(3)} mm plus a ${params.relief} mm face.` : '';
  $('selectedNote').textContent =
    [spec.contours.length ? 'Mirrored, as cut.' : '', size, glued,
     ...notesFor(item).map((note) => `${note[0].toUpperCase()}${note.slice(1)}.`)].filter(Boolean).join(' ');
}

function showSizeNotes() {
  const points = number('points', 48);
  const notes = [`Body ${(points * 0.013837 * INCH_MM).toFixed(3)} mm.`,
                 `Type high ${typeHigh().toFixed(3)} mm.`];
  if (layout.kind === 'type' && layout.metrics) {
    notes.push(`Letters at ${(layout.metrics.letterScale * 100).toFixed(2)}% of the font's size.`);
  }
  $('sizeNote').textContent = notes.join(' ');

  const resin = PRINTERS[$('printer').value].family === 'resin';
  const warning = layout.method !== 'print' ? ''
    : points < 14 ? 'Probably too small to print in plastic.'
    : points < 36 && !resin ? 'Doubtful on a filament printer. Resin is more likely to work.' : '';
  $('sizeWarn').textContent = warning;
  $('sizeWarn').hidden = !warning;
  for (const chip of $('sizeChips').children) {
    chip.setAttribute('aria-pressed', String(Number(chip.textContent) === points));
  }

  const block = layout.items.get('art')?.spec;
  $('artNote').textContent = block
    ? `Block ${(block.width / PICA_MM).toFixed(2)} × ${(block.body / PICA_MM).toFixed(2)} picas ` +
      `(${block.width.toFixed(1)} × ${block.body.toFixed(1)} mm).` : '';
}

function showStatus() {
  const { items, skipped, kind, message } = layout;
  const all = [...items.values()];
  const done = all.filter((i) => weak.has(i.id) || failed.has(i.id)).length;
  const total = all.reduce((sum, item) => sum + item.count, 0);
  const kinds = all.filter((item) => item.count > 0).length;
  const noun = { type: 'sort', spacing: 'spacing piece', art: 'block' }[kind];
  if (!exporting) {
    $('status').textContent = message
      ?? (done < all.length ? `Checking ${noun}s: ${done} of ${all.length}…`
        : `${plural(all.length, noun)} ready.`);
    $('summary').textContent = kind === 'type' ? `${kinds} characters, ${total} pieces of type`
      : kind === 'spacing' ? `${kinds} sizes, ${total} pieces` : `${total} block${total === 1 ? '' : 's'}`;
    $('download').disabled = !total;
  }

  const list = $('warnings');
  list.textContent = '';
  const add = (text) => {
    const entry = document.createElement('li');
    entry.textContent = text;
    list.append(entry);
  };
  const groups = new Map();
  for (const [char, why] of skipped) groups.set(why, [...(groups.get(why) ?? []), char]);
  for (const [why, chars] of groups) add(`Left out, ${why}: ${chars.join(' ')}`);
  if (kind === 'art' && art) art.notes.forEach((note) => add(`In this drawing, ${note}.`));
  if (layout.method !== 'cnc' && all.some((i) =>
    i.spec.width > number('bedX', 220) || i.spec.body > number('bedY', 220))) {
    add('Some blocks are larger than the printer bed. They are left off the build plates.');
  }

  const flagged = (test) => all.filter(test)
    .map((i) => (kind === 'type' ? i.label : i.label.replace(/,.*/, '')));
  const warned = (start) => flagged((i) => i.spec.warnings.some((w) => w.startsWith(start)));
  for (const [label, names] of [
    ['Cut off at top or bottom (use "Fit all characters" under Shape)', warned('cut off')],
    ['Widened to hold an overhang', warned('widened')],
    ['Narrow and possibly fragile', warned('only')],
    ['Thinner than most printers can make well', warned('thinner')],
    [layout.method === 'laser' ? 'Parts too fine to cut safely' : 'Lines too thin for this printer',
      flagged((i) => weak.get(i.id)?.thin.length)],
    ['The bit cannot reach everywhere', flagged((i) => weak.get(i.id)?.blocked)],
    ['Could not be built', flagged((i) => failed.has(i.id))],
  ]) {
    if (names.length) add(`${label}: ${names.join(kind === 'type' ? ' ' : ', ')}`);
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
  const { kind, method: how } = layout;
  const items = [...layout.items.values()].filter((item) => item.count > 0 && !failed.has(item.id));
  if (!items.length) return;
  exporting = true;
  job++;

  const points = number('points', 48);
  const slug = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'type';
  const name = kind === 'type' ? `${slug(font.name)}_${points}pt`
    : kind === 'spacing' ? `spacing_${points}pt`
    : `${items[0].stem}_${number('artPicas', 24)}pc`;
  zipName = `${name}${how === 'print' ? '' : `_${how}`}.zip`;
  $('download').disabled = true;
  $('summary').textContent = 'Building…';

  const record = store.collect(form, {
    overrides: [...overrides],
    font: font?.name,
    fontFile: fontFileName,
    drawing: art?.name,
    derived: {
      typeHeightMm: typeHigh(),
      ...(layout.metrics && {
        bodyMm: layout.metrics.body,
        baselineMm: layout.metrics.baseline,
        letterScale: layout.metrics.letterScale,
      }),
    },
    files: Object.fromEntries(items.map((i) => [i.stem, i.label])),
  });
  const bit = number('bit', 0.8);
  worker.postMessage({
    type: 'export',
    record,
    items: items.map(({ stem, label, count, spec, params }) => ({ stem, label, count, spec, params })),
    options: {
      method: how,
      bed: [number('bedX', 220), number('bedY', 220)],
      sheet: [number('stockW', 300), number('stockH', 200)],
      gap: how === 'cnc' ? bit + 2 : 2,
      kerf: number('kerf', 0.15),
    },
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

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- worker replies -------------------------------------------------------

worker.onmessage = ({ data }) => {
  const current = () => data.key.startsWith(`${layout.key}|`);
  const idOf = () => data.key.slice(layout.key.length + 1);
  if (data.type === 'built' || data.type === 'failed') {
    if (!current()) return;
    const id = idOf();
    if (data.type === 'built') weak.set(id, data);
    else failed.set(id, data.message);
    if (cards.has(id)) paintCard(id);
    if (id === selected && layout.items.has(id)) {
      drawFace(layout.items.get(id));
      showNote(layout.items.get(id));
    }
    showStatus();
  } else if (data.type === 'mesh') {
    if (!current() || idOf() !== selected) return;
    weak.set(selected, data);
    view.show(data.positions, `${layout.kind}|${selected}|${number('points', 48)}`);
    drawFace(layout.items.get(selected));
    showNote(layout.items.get(selected));
  } else if (data.type === 'art') {
    if (data.request !== artRequest.number) return;
    artBlock = { key: artRequest.key, spec: data.spec };
    update();
  } else if (data.type === 'progress') {
    $('summary').textContent = `Building ${data.done} of ${data.total}…`;
  } else if (data.type === 'zip') {
    save(data.zip, zipName);
    finishExport();
    const parts = [data.plates && plural(data.plates, 'build plate'),
                   data.sheets && plural(data.sheets, 'cutting sheet')].filter(Boolean);
    $('summary').textContent += `. Downloaded, ${parts.join(' and ') || 'models only'}.`;
  } else if (data.type === 'error') {
    if (data.during === 'art') {
      if (data.request !== artRequest.number) return;
      artBlock = { key: artRequest.key, error: data.message };
      update();
      return;
    }
    showError(`Could not ${data.during === 'export' ? 'make the download' : 'build'}: ${data.message}`);
    if (data.during === 'export') finishExport();
  }
};
worker.onerror = () => showError('The 3D builder failed to start. Try a current version of your browser.');

// ---- files and settings ---------------------------------------------------

function applyFit(fit) {
  $('letterScale').value = fit?.letterScale ?? '';
  $('baselineShift').value = fit?.baselineShift ?? '0';
}

async function useFont(getBytes, name) {
  try {
    const next = loadFont(await getBytes());
    font = next;
    fontFileName = name;
    fontSerial++;
    // a fit belongs to the font it was worked out for
    applyFit(savedFit?.font === font.name ? savedFit : null);
    if (savedFit?.font === font.name) {
      savedFit = null;
      $('loadNote').textContent = 'Settings and font now match.';
    } else {
      for (const key of [...overrides.keys()]) if (key.startsWith('type:')) overrides.delete(key);
    }
    $('fontName').textContent = `${font.name} (${name})`;
    update();
  } catch (error) {
    showError(`Could not read that font. ${error.message}`);
  }
}

async function useDrawing(file) {
  try {
    const { shapes, notes } = readSvg(await file.text());
    art = { name: file.name, shapes, notes, serial: (art?.serial ?? 0) + 1 };
    overrides.delete('art:art');
    update();
  } catch (error) {
    art = null;
    update();
    showError(`Could not read that drawing. ${error.message}`);
  }
}

async function loadSettings(file) {
  try {
    const record = await store.readRecord(file);
    store.apply(form, record.controls);
    overrides.clear();
    for (const entry of Array.isArray(record.overrides) ? record.overrides : []) {
      const [key, count] = Array.isArray(entry) ? entry : [];
      if (typeof key === 'string' && Number.isInteger(count) && count >= 0) overrides.set(key, count);
    }
    remember();

    const notes = ['Settings loaded.'];
    const fit = {
      font: record.font,
      letterScale: record.controls.letterScale,
      baselineShift: record.controls.baselineShift,
    };
    savedFit = null;
    if (tab() === 'type' && record.font && record.font !== font?.name) {
      savedFit = fit;
      applyFit(null);
      notes.push(`Now choose the font they were made with: ${record.font} (${record.fontFile}).`);
    }
    if (tab() === 'art' && record.drawing && record.drawing !== art?.name) {
      notes.push(`Now choose the drawing: ${record.drawing}.`);
    }
    $('loadNote').textContent = notes.join(' ');
    update();
  } catch (error) {
    showError(error.message);
  }
}

function applyPrinter() {
  const printer = PRINTERS[$('printer').value];
  for (const id of ['minFeature', 'bedX', 'bedY']) $(id).value = printer[id];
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

// ---- start ----------------------------------------------------------------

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

$('spacingHigh').value = SPACING_HIGH_IN;
restore();
showControls();

form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('input', (event) => {
  const { id, type } = event.target;
  if (type === 'file') return;
  if (id === 'printer') applyPrinter();
  // a new quantity rule replaces numbers typed onto cards
  const resets = { mode: 'type:', each: 'type:', capitals: 'type:', lowercase: 'type:', text: 'type:',
                   leadCount: 'spacing:lead', artCount: 'art:' }[id];
  if (resets) for (const key of [...overrides.keys()]) if (key.startsWith(resets)) overrides.delete(key);
  if (SAVED.includes(id)) remember();
  updateSoon();
});
const onFile = (id, use) => $(id).addEventListener('change', () => {
  const file = $(id).files[0];
  if (file) use(file);
});
onFile('fontFile', (file) => useFont(() => file.arrayBuffer(), file.name));
onFile('artFile', useDrawing);
onFile('settingsFile', async (file) => {
  await loadSettings(file);
  $('settingsFile').value = '';     // so the same file can be loaded again
});
$('fit').addEventListener('click', () => {
  if (!font) return;
  const fitted = fitAll(font, number('points', 48), wantedChars().join(''));
  $('letterScale').value = (fitted.letterScale * 100).toFixed(2);
  $('baselineShift').value = fitted.baselineShift.toFixed(3);
  update();
});
$('unfit').addEventListener('click', () => {
  applyFit(null);
  update();
});
$('proofText').addEventListener('input', () => layout && drawProof());
$('mirrored').addEventListener('change', () => { for (const id of cards.keys()) paintCard(id); });
$('download').addEventListener('click', download);
window.addEventListener('resize', updateSoon);

update();
useFont(async () => {
  const response = await fetch('fonts/DejaVuSerif.ttf');
  if (!response.ok) throw new Error('The sample font is missing.');
  return response.arrayBuffer();
}, 'DejaVuSerif.ttf');
