// Reading SVG artwork into polygons, in the drawing's own units (y down).
// readSvg() needs a browser (DOMParser); the rest runs anywhere.

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Matrices are [a, b, c, d, e, f], as in SVG. */
export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function parseTransform(text) {
  let result = IDENTITY;
  for (const [, name, list] of (text ?? '').matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const v = list.trim().split(/[\s,]+/).map(Number);
    const radians = (degrees) => (degrees * Math.PI) / 180;
    let m = IDENTITY;
    if (name === 'matrix') m = v;
    else if (name === 'translate') m = [1, 0, 0, 1, v[0], v[1] ?? 0];
    else if (name === 'scale') m = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (name === 'skewX') m = [1, 0, Math.tan(radians(v[0])), 1, 0, 0];
    else if (name === 'skewY') m = [1, Math.tan(radians(v[0])), 0, 1, 0, 0];
    else if (name === 'rotate') {
      const [c, s] = [Math.cos(radians(v[0])), Math.sin(radians(v[0]))];
      m = [c, s, -s, c, 0, 0];
      if (v.length > 2) {
        m = multiply(multiply([1, 0, 0, 1, v[1], v[2]], m), [1, 0, 0, 1, -v[1], -v[2]]);
      }
    }
    result = multiply(result, m);
  }
  return result;
}

const steps = (deviation, tolerance) =>
  Math.min(200, Math.max(1, Math.ceil(Math.sqrt(deviation / tolerance))));

/** Points along an elliptical arc, after the SVG specification's centre conversion. */
function arc(from, rx, ry, rotation, large, sweep, to, tolerance) {
  if (!rx || !ry) return [to];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const phi = (rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(phi), Math.sin(phi)];
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = c * dx + s * dy;
  const y1 = -s * dx + c * dy;
  const grow = Math.sqrt((x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry));
  if (grow > 1) {
    rx *= grow;
    ry *= grow;
  }
  const top = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const bottom = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  if (!bottom) return [to];
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / bottom));
  const cx1 = (factor * rx * y1) / ry;
  const cy1 = (-factor * ry * x1) / rx;
  const cx = c * cx1 - s * cy1 + (from[0] + to[0]) / 2;
  const cy = s * cx1 + c * cy1 + (from[1] + to[1]) / 2;
  const start = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let turn = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - start;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  if (sweep && turn < 0) turn += 2 * Math.PI;

  const radius = Math.max(rx, ry);
  const stepAngle = 2 * Math.acos(Math.max(-1, 1 - tolerance / radius));
  const count = Math.min(400, Math.max(2, Math.ceil(Math.abs(turn) / (stepAngle || 0.1))));
  const points = [];
  for (let i = 1; i <= count; i++) {
    const a = start + (turn * i) / count;
    points.push([cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s,
                 cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c]);
  }
  points[points.length - 1] = to;
  return points;
}

/** Path data to [{ points, closed }]. `tolerance` is the allowed curve error. */
export function parsePath(d, tolerance) {
  const paths = [];
  let points = [];
  let at = 0;
  let current = [0, 0];
  let start = [0, 0];
  let command = '';
  let previous = '';
  let control = [0, 0];

  const skip = () => { while (/[\s,]/.test(d[at] ?? '')) at++; };
  const number = () => {
    skip();
    const pattern = /[+-]?(\d*\.\d+|\d+\.?)([eE][+-]?\d+)?/y;
    pattern.lastIndex = at;
    const match = pattern.exec(d);
    if (!match) throw new Error('bad path data');
    at = pattern.lastIndex;
    return Number(match[0]);
  };
  const flag = () => {          // arc flags may be written with nothing between them
    skip();
    return d[at++] === '1';
  };
  const point = (relative) => {
    const x = number();
    const y = number();
    return relative ? [current[0] + x, current[1] + y] : [x, y];
  };
  const finish = (closed) => {
    if (points.length > 1) paths.push({ points, closed });
    points = [];
  };
  const begin = () => { if (!points.length) points.push(current); };
  const cubic = (c1, c2, end) => {
    const p0 = current;
    const n = steps(0.75 * Math.max(
      Math.hypot(p0[0] - 2 * c1[0] + c2[0], p0[1] - 2 * c1[1] + c2[1]),
      Math.hypot(c1[0] - 2 * c2[0] + end[0], c1[1] - 2 * c2[1] + end[1])), tolerance);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      points.push([0, 1].map((k) =>
        u * u * u * p0[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * end[k]));
    }
  };
  const quadratic = (c, end) => {
    const p0 = current;
    const n = steps(Math.hypot(p0[0] - 2 * c[0] + end[0], p0[1] - 2 * c[1] + end[1]) / 4, tolerance);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      points.push([0, 1].map((k) => u * u * p0[k] + 2 * u * t * c[k] + t * t * end[k]));
    }
  };
  const reflected = (kinds) => (kinds.includes(previous)
    ? [2 * current[0] - control[0], 2 * current[1] - control[1]] : current);

  for (skip(); at < d.length; skip()) {
    if (/[a-zA-Z]/.test(d[at])) command = d[at++];
    else if (!command || command === 'z' || command === 'Z') throw new Error('bad path data');
    const relative = command === command.toLowerCase();
    const kind = command.toUpperCase();

    if (kind === 'M') {
      finish(false);
      current = start = point(relative);
      points.push(current);
      command = relative ? 'l' : 'L';      // further pairs are lines
    } else if (kind === 'Z') {
      finish(true);
      current = start;
    } else {
      begin();
      let end;
      if (kind === 'L') {
        end = point(relative);
        points.push(end);
      } else if (kind === 'H' || kind === 'V') {
        const k = kind === 'H' ? 0 : 1;
        end = [...current];
        end[k] = number() + (relative ? current[k] : 0);
        points.push(end);
      } else if (kind === 'C' || kind === 'S') {
        const c1 = kind === 'C' ? point(relative) : reflected(['C', 'S']);
        const c2 = point(relative);
        end = point(relative);
        cubic(c1, c2, end);
        control = c2;
      } else if (kind === 'Q' || kind === 'T') {
        const c = kind === 'Q' ? point(relative) : reflected(['Q', 'T']);
        end = point(relative);
        quadratic(c, end);
        control = c;
      } else if (kind === 'A') {
        const rx = number();
        const ry = number();
        const rotation = number();
        const large = flag();
        const sweep = flag();
        end = point(relative);
        points.push(...arc(current, rx, ry, rotation, large, sweep, end, tolerance));
      } else {
        throw new Error('bad path data');
      }
      current = end;
    }
    previous = kind;
  }
  finish(false);
  return paths;
}

/** A drawn line as a set of overlapping capsules, all wound the same way. */
export function strokeContours(paths, width) {
  const r = width / 2;
  const half = (centre, from) => Array.from({ length: 9 }, (_, i) => {
    const a = from + (Math.PI * i) / 8;
    return [centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)];
  });
  const contours = [];
  for (const { points, closed } of paths) {
    const all = closed ? [...points, points[0]] : points;
    for (let i = 1; i < all.length; i++) {
      const [p, q] = [all[i - 1], all[i]];
      const angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
      contours.push([...half(q, angle - Math.PI / 2), ...half(p, angle + Math.PI / 2)]);
    }
  }
  return contours;
}

/** The outline of a basic shape element as path data. `get` reads an attribute. */
export function shapePath(tag, get) {
  const value = (name) => parseFloat(get(name) ?? '0') || 0;
  if (tag === 'path') return get('d') ?? '';
  if (tag === 'line') return `M${value('x1')} ${value('y1')}L${value('x2')} ${value('y2')}`;
  if (tag === 'polygon' || tag === 'polyline') {
    const list = (get('points') ?? '').trim();
    if (!list) return '';
    return `M${list}${tag === 'polygon' ? 'Z' : ''}`;
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const [cx, cy] = [value('cx'), value('cy')];
    const rx = tag === 'circle' ? value('r') : value('rx');
    const ry = tag === 'circle' ? value('r') : value('ry');
    if (!(rx > 0 && ry > 0)) return '';
    return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
  }
  if (tag === 'rect') {
    const [x, y, w, h] = [value('x'), value('y'), value('width'), value('height')];
    if (!(w > 0 && h > 0)) return '';
    const rx = Math.min(value('rx') || value('ry'), w / 2);
    const ry = Math.min(value('ry') || value('rx'), h / 2);
    if (!rx) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
    const corner = (px, py) => `A${rx} ${ry} 0 0 1 ${px} ${py}`;
    return `M${x + rx} ${y}H${x + w - rx}${corner(x + w, y + ry)}V${y + h - ry}` +
      `${corner(x + w - rx, y + h)}H${x + rx}${corner(x, y + h - ry)}V${y + ry}${corner(x + rx, y)}Z`;
  }
  return '';
}

const SHAPES = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line'];
const HIDDEN = ['defs', 'clipPath', 'mask', 'pattern', 'symbol', 'marker', 'metadata',
                'title', 'desc', 'style', 'script', 'filter', 'linearGradient', 'radialGradient'];
const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'visibility'];
const OWN = ['display', 'opacity', 'fill-opacity', 'stroke-opacity', 'clip-path', 'mask'];

/** Rules from <style> blocks, weakest first. Only simple selectors are matched. */
function styleRules(doc) {
  const rules = [];
  for (const style of doc.getElementsByTagName('style')) {
    const css = style.textContent.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of selectors.split(',').map((s) => s.trim()).filter(Boolean)) {
        const weight = (selector.match(/#/g)?.length ?? 0) * 100 +
          (selector.match(/\./g)?.length ?? 0) * 10 + 1;
        rules.push({ selector, weight, declarations: declarations(body) });
      }
    }
  }
  return rules.sort((a, b) => a.weight - b.weight);
}

function declarations(text) {
  const result = {};
  for (const part of (text ?? '').split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0) {
      result[part.slice(0, colon).trim().toLowerCase()] =
        part.slice(colon + 1).replace('!important', '').trim();
    }
  }
  return result;
}

/** 'add' for a colour that prints, 'subtract' for one that cuts away, null for none. */
function ink(paint, notes) {
  const value = (paint ?? '').trim();
  if (value === 'none' || value === 'transparent') return null;
  if (value.startsWith('url(')) {
    notes.add('gradients and patterns are treated as solid black');
    return 'add';
  }
  // let the browser read any colour notation
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = '#000000';
  context.fillStyle = value;
  const read = context.fillStyle;
  const rgb = read.startsWith('#')
    ? [1, 3, 5].map((i) => parseInt(read.slice(i, i + 2), 16))
    : read.match(/[\d.]+/g).slice(0, 3).map(Number);
  const brightness = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return brightness > 0.5 ? 'subtract' : 'add';
}

/**
 * @returns { shapes: [{ contours, rule, op }], notes: [string] }
 * Shapes are in painting order. The file is only parsed, never put on the page.
 */
export function readSvg(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || root.localName !== 'svg') {
    throw new Error('This is not a readable SVG file.');
  }
  const rules = styleRules(doc);
  const ids = new Map([...doc.getElementsByTagName('*')]
    .filter((e) => e.hasAttribute('id')).map((e) => [e.getAttribute('id'), e]));
  const viewBox = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const size = Math.max(viewBox[2] || parseFloat(root.getAttribute('width')) || 0,
                        viewBox[3] || parseFloat(root.getAttribute('height')) || 0) || 1000;
  const tolerance = size / 4000;
  const shapes = [];
  const notes = new Set();
  let visited = 0;

  function walk(element, inherited, matrix, depth) {
    const tag = element.localName;
    if (++visited > 20000) throw new Error('This drawing has too many parts.');

    const own = {};
    for (const name of [...INHERITED, ...OWN]) {
      if (element.hasAttribute(name)) own[name] = element.getAttribute(name);
    }
    for (const rule of rules) {
      try {
        if (element.matches(rule.selector)) Object.assign(own, rule.declarations);
      } catch { /* a selector this engine cannot read */ }
    }
    Object.assign(own, declarations(element.getAttribute('style')));
    const style = { ...inherited };
    for (const name of INHERITED) if (own[name] && own[name] !== 'inherit') style[name] = own[name];

    if (own.display === 'none' || Number(own.opacity ?? 1) === 0) return;
    if ((own['clip-path'] ?? 'none') !== 'none' || (own.mask ?? 'none') !== 'none') {
      notes.add('clipping and masks are ignored');
    }
    let here = multiply(matrix, parseTransform(element.getAttribute('transform')));

    if (tag === 'text') { notes.add('text was left out: convert it to outlines first'); return; }
    if (tag === 'image') { notes.add('pictures inside the file were left out: only vectors print'); return; }
    if (tag === 'use') {
      const href = element.getAttribute('href') ?? element.getAttribute('xlink:href') ?? '';
      const target = ids.get(href.slice(1));
      if (!target || depth > 8) return;
      here = multiply(here, [1, 0, 0, 1, parseFloat(element.getAttribute('x')) || 0,
                             parseFloat(element.getAttribute('y')) || 0]);
      const group = target.localName === 'symbol' ? [...target.children] : [target];
      for (const child of group) walk(child, style, here, depth + 1);
      return;
    }

    if (SHAPES.includes(tag) && style.visibility !== 'hidden') {
      const scale = Math.sqrt(Math.abs(here[0] * here[3] - here[1] * here[2]));
      if (!scale) return;
      let paths;
      try {
        paths = parsePath(shapePath(tag, (name) => element.getAttribute(name)), tolerance / scale);
      } catch {
        notes.add('a damaged path was left out');
        return;
      }
      paths = paths.map((p) => ({ ...p, points: p.points.map((q) => apply(here, q)) }));

      const fill = ink(style.fill ?? 'black', notes);
      const contours = paths.filter((p) => p.points.length > 2).map((p) => p.points);
      if (fill && tag !== 'line' && contours.length && Number(own['fill-opacity'] ?? 1) > 0) {
        const rule = style['fill-rule'] === 'evenodd' ? 'EvenOdd' : 'NonZero';
        shapes.push({ contours, rule, op: fill });
      }
      const stroke = ink(style.stroke ?? 'none', notes);
      const width = parseFloat(style['stroke-width'] ?? '1') * scale;
      if (stroke && width > 0 && Number(own['stroke-opacity'] ?? 1) > 0) {
        shapes.push({ contours: strokeContours(paths, width), rule: 'NonZero', op: stroke });
      }
      return;
    }

    for (const child of element.children) {
      if (!HIDDEN.includes(child.localName)) walk(child, style, here, depth);
    }
  }

  walk(root, {}, IDENTITY, 0);
  if (!shapes.length) throw new Error('No printable shapes were found in this drawing.');
  return { shapes, notes: [...notes] };
}
