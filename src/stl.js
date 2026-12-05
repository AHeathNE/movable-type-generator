/**
 * Binary STL from one or more placed meshes.
 * @param parts [{ positions: Float32Array, x?: number, y?: number }]
 */
export function toStl(parts) {
  const triangles = parts.reduce((sum, part) => sum + part.positions.length / 9, 0);
  const buffer = new ArrayBuffer(84 + triangles * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triangles, true);
  let at = 84;
  for (const { positions, x = 0, y = 0 } of parts) {
    for (let t = 0; t < positions.length; t += 9) {
      const v = [0, 1, 2].map((i) => [
        positions[t + i * 3] + x, positions[t + i * 3 + 1] + y, positions[t + i * 3 + 2]]);
      const a = [0, 1, 2].map((i) => v[1][i] - v[0][i]);
      const b = [0, 1, 2].map((i) => v[2][i] - v[0][i]);
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const length = Math.hypot(...n) || 1;
      for (const value of [...n.map((q) => q / length), ...v[0], ...v[1], ...v[2]]) {
        view.setFloat32(at, value, true);
        at += 4;
      }
      at += 2;
    }
  }
  return new Uint8Array(buffer);
}
