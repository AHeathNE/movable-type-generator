// Where each letter sits on its block. Millimetres, y up from the bottom of the body.
import { POINT_MM } from './units.js';

// The baseline comes from this fixed set, never from the characters being made,
// so that sorts made later still line up with ones made earlier.
export const REFERENCE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function extents(font, chars) {
  let up = 0;
  let down = 0;
  for (const char of chars) {
    const box = font.has(char) && font.ink(char);
    if (!box) continue;
    up = Math.max(up, box.yMax);
    down = Math.max(down, -box.yMin);
  }
  return { up, down };
}

function referenceExtents(font) {
  const found = extents(font, REFERENCE);
  return found.up + found.down > 0 ? found : { up: font.ascender, down: -font.descender };
}

/**
 * settings: points, letterScale (null = automatic), baselineShift (mm)
 */
export function metrics(font, settings) {
  const body = settings.points * POINT_MM;
  const { up, down } = referenceExtents(font);
  const automatic = Math.min(1, font.upm / (up + down));
  const letterScale = settings.letterScale ?? automatic;
  const scale = (body / font.upm) * letterScale;      // mm per font unit
  const baseline = down * scale + (body - (up + down) * scale) / 2 + (settings.baselineShift ?? 0);
  return { body, scale, baseline, letterScale };
}

/** The letter scale and baseline shift at which every one of `chars` fits the body. */
export function fitAll(font, points, chars) {
  const body = points * POINT_MM;
  const all = extents(font, REFERENCE + chars);
  if (all.up + all.down === 0) return { letterScale: 1, baselineShift: 0 };
  // round down so the rounded value still fits
  const letterScale = Math.floor(Math.min(1, font.upm / (all.up + all.down)) * 10000) / 10000;
  const scale = (body / font.upm) * letterScale;
  const wanted = all.down * scale + (body - (all.up + all.down) * scale) / 2;
  const standard = metrics(font, { points, letterScale }).baseline;
  return { letterScale, baselineShift: wanted - standard };
}

/**
 * Describe one sort, unmirrored: x from the left edge as printed, y up from the
 * bottom of the body. settings adds: adjustWidth, adjustBody (mm).
 */
export function sortSpec(font, char, settings, m = metrics(font, settings)) {
  if (!font.has(char)) return { char, skip: 'not in this font' };
  const raw = font.contours(char, 0.004 / m.scale);
  if (!raw.length) return { char, skip: 'blank (use your own spacing material)' };

  const box = font.ink(char);
  const advance = font.advance(char) * m.scale;
  const left = Math.min(0, box.xMin * m.scale);
  const right = Math.max(advance, box.xMax * m.scale);
  const adjustWidth = settings.adjustWidth ?? 0;
  const adjustBody = settings.adjustBody ?? 0;
  const width = right - left + adjustWidth;
  const body = m.body + adjustBody;

  const shiftX = -left + adjustWidth / 2;
  const shiftY = m.baseline + adjustBody / 2;
  const contours = raw.map((c) => c.map(([x, y]) => [x * m.scale + shiftX, y * m.scale + shiftY]));

  const warnings = [];
  const overhang = right - left - advance;
  if (overhang > 0.05) warnings.push(`widened ${overhang.toFixed(2)} mm to hold an overhang`);
  const cut = Math.max(box.yMax * m.scale + m.baseline - m.body, -(box.yMin * m.scale + m.baseline));
  if (cut > 0.01) warnings.push(`cut off by ${cut.toFixed(2)} mm: use "Fit all characters"`);
  if (width < 3) warnings.push(`only ${width.toFixed(2)} mm wide, may be fragile`);
  if (width <= 0.5) return { char, skip: 'no usable width' };

  return { char, width, body, baseline: shiftY, contours, warnings };
}
