// Reading a font file. Everything here is in font units, y up.
import { parse } from '../vendor/opentype/opentype.mjs';

export function loadFont(buffer) {
  const tag = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, 4));
  if (tag === 'wOF2') throw new Error('WOFF2 fonts are not supported. Use a .ttf, .otf or .woff file.');
  if (tag === 'ttcf') throw new Error('Font collections (.ttc) are not supported. Use a single font file.');
  const font = parse(buffer);
  const upm = font.unitsPerEm;

  const english = (key) => font.getEnglishName?.(key);
  const name = [english('fontFamily'), english('fontSubfamily')].filter(Boolean).join(' ') || 'Unnamed font';

  const has = (char) => font.charToGlyph(char).index !== 0;
  const advance = (char) => font.charToGlyph(char).advanceWidth;

  /** Outline as closed polygons. `tolerance` is the allowed error in font units. */
  function contours(char, tolerance = upm / 4000) {
    const result = [];
    let current = [];
    let x = 0;
    let y = 0;
    const close = () => {
      const first = current[0];
      const last = current[current.length - 1];
      if (current.length > 1 && first[0] === last[0] && first[1] === last[1]) current.pop();
      if (current.length > 2) result.push(current);
      current = [];
    };
    const steps = (deviation) => Math.min(100, Math.max(1, Math.ceil(Math.sqrt(deviation / tolerance))));

    for (const c of font.charToGlyph(char).path.commands) {
      if (c.type === 'M') {
        close();
        current.push([c.x, c.y]);
      } else if (c.type === 'L') {
        current.push([c.x, c.y]);
      } else if (c.type === 'Q') {
        const n = steps(Math.hypot(x - 2 * c.x1 + c.x, y - 2 * c.y1 + c.y) / 4);
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const u = 1 - t;
          current.push([u * u * x + 2 * u * t * c.x1 + t * t * c.x,
                        u * u * y + 2 * u * t * c.y1 + t * t * c.y]);
        }
      } else if (c.type === 'C') {
        const n = steps(0.75 * Math.max(
          Math.hypot(x - 2 * c.x1 + c.x2, y - 2 * c.y1 + c.y2),
          Math.hypot(c.x1 - 2 * c.x2 + c.x, c.y1 - 2 * c.y2 + c.y)));
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const u = 1 - t;
          current.push([
            u * u * u * x + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
            u * u * u * y + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y]);
        }
      } else {
        close();
        continue;
      }
      x = c.x;
      y = c.y;
    }
    close();
    return result;
  }

  const inkCache = new Map();
  /** Bounding box of the ink, or null for a blank glyph. */
  function ink(char) {
    if (!inkCache.has(char)) {
      const points = contours(char).flat();
      inkCache.set(char, points.length ? {
        xMin: Math.min(...points.map((p) => p[0])),
        xMax: Math.max(...points.map((p) => p[0])),
        yMin: Math.min(...points.map((p) => p[1])),
        yMax: Math.max(...points.map((p) => p[1])),
      } : null);
    }
    return inkCache.get(char);
  }

  return {
    name, upm, has, advance, contours, ink,
    ascender: font.ascender,
    descender: font.descender,
  };
}
