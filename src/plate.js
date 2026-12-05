/**
 * Arrange sorts in rows on as many build plates as needed.
 * @param items [{ id, width, depth, count }]
 * @returns [[{ id, x, y }]] one list per plate
 */
export function packPlates(items, bedX, bedY, gap = 3) {
  const plates = [];
  let plate = null;
  let x = 0;
  let y = 0;
  let row = 0;
  for (const item of items) {
    if (item.count > 0 && (item.width > bedX || item.depth > bedY)) {
      throw new Error('A sort is larger than the build plate.');
    }
    for (let n = 0; n < item.count; n++) {
      if (plate && x + item.width > bedX) {
        x = 0;
        y += row + gap;
        row = 0;
      }
      if (!plate || y + item.depth > bedY) {
        plate = [];
        plates.push(plate);
        x = y = row = 0;
      }
      plate.push({ id: item.id, x, y });
      x += item.width + gap;
      row = Math.max(row, item.depth);
    }
  }
  return plates;
}
