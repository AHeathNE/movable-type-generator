// Flat drawings of blocks on a canvas.

export function prepare(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  return { context, width, height, colour: getComputedStyle(document.body) };
}

export function fillPolygons(context, polygons, x, y, scale, spec, mirrored) {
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
  context.fill('nonzero');
}

/** One block seen from above. `marks` are problem areas, drawn in red. */
export function drawBlock(canvas, spec, { mirrored = false, baseline = false, marks = [] } = {}) {
  const { context, width, height, colour } = prepare(canvas);
  if (!width || !height) return;
  const scale = Math.min((width - 4) / spec.width, (height - 4) / spec.body);
  const x = (width - spec.width * scale) / 2;
  const y = (height - spec.body * scale) / 2;

  context.strokeStyle = colour.getPropertyValue(spec.contours.length ? '--line' : '--soft');
  context.strokeRect(x, y, spec.width * scale, spec.body * scale);
  context.fillStyle = colour.color;
  fillPolygons(context, spec.contours, x, y, scale, spec, mirrored);

  if (baseline && spec.baseline) {
    const base = y + (spec.body - spec.baseline) * scale;
    context.strokeStyle = colour.getPropertyValue('--accent');
    context.beginPath();
    context.moveTo(x, base);
    context.lineTo(x + spec.width * scale, base);
    context.stroke();
  }
  if (marks.length) {
    context.fillStyle = colour.getPropertyValue('--accent');
    fillPolygons(context, marks, x, y, scale, spec, mirrored);
  }
}
