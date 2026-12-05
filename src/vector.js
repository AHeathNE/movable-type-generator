// Cutting files. Input is in mm with y up; layers are [{ name, colour, polygons }].

const n = (v) => Number(v.toFixed(4));

export function toSvg(width, height, layers) {
  const groups = layers.map(({ name, colour, polygons }) => {
    const path = polygons.map((polygon) =>
      'M' + polygon.map(([x, y]) => `${n(x)} ${n(height - y)}`).join('L') + 'Z').join('');
    return `  <g id="${name}" fill="none" stroke="${colour}" stroke-width="0.05">\n` +
           `    <path d="${path}"/>\n  </g>\n`;
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}mm" height="${n(height)}mm" ` +
    `viewBox="0 0 ${n(width)} ${n(height)}">\n${groups.join('')}</svg>\n`;
}

// AutoCAD colour numbers for the colours used here
const DXF_COLOUR = { red: 1, blue: 5, black: 7 };

/** A plain R12 DXF with closed polylines, units mm. */
export function toDxf(layers) {
  const out = [];
  const pair = (code, value) => out.push(String(code), String(value));
  pair(0, 'SECTION'); pair(2, 'HEADER');
  pair(9, '$ACADVER'); pair(1, 'AC1009');
  pair(9, '$INSUNITS'); pair(70, 4);
  pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'ENTITIES');
  for (const { name, colour, polygons } of layers) {
    for (const polygon of polygons) {
      pair(0, 'POLYLINE'); pair(8, name); pair(62, DXF_COLOUR[colour] ?? 7);
      pair(66, 1); pair(70, 1); pair(10, 0); pair(20, 0); pair(30, 0);
      for (const [x, y] of polygon) {
        pair(0, 'VERTEX'); pair(8, name); pair(10, n(x)); pair(20, n(y)); pair(30, 0);
      }
      pair(0, 'SEQEND'); pair(8, name);
    }
  }
  pair(0, 'ENDSEC'); pair(0, 'EOF');
  return out.join('\n') + '\n';
}
