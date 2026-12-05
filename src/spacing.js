// Spacing material: spaces and quads, leads and slugs. All lower than type high.
import { POINT_MM, INCH_MM } from './units.js';
import { PICA_MM } from './art.js';

// A starting value only: match it to your own metal spacing.
export const SPACING_HIGH_IN = 0.8;

export const SPACES = [
  { id: 'space5', label: '5-to-em space', em: 1 / 5, count: 20 },
  { id: 'space4', label: '4-to-em space', em: 1 / 4, count: 20 },
  { id: 'space3', label: '3-to-em space', em: 1 / 3, count: 40 },
  { id: 'enquad', label: 'En quad', em: 1 / 2, count: 20 },
  { id: 'emquad', label: 'Em quad', em: 1, count: 20 },
  { id: 'quad2', label: '2-em quad', em: 2, count: 10 },
  { id: 'quad3', label: '3-em quad', em: 3, count: 10 },
];

export const LEADS = [1, 2, 3, 6, 12];
export const leadName = (points) => `${points} pt ${points >= 6 ? 'slug' : 'lead'}`;

/**
 * @param o  points, height (mm), adjustWidth, adjustBody, footChamfer, nick,
 *           nickRadius, nickHeight
 */
export function spaceItems(o) {
  return SPACES.map(({ id, label, em, count }) => {
    const width = o.points * POINT_MM * em + (o.adjustWidth ?? 0);
    const body = o.points * POINT_MM + (o.adjustBody ?? 0);
    const warnings = width < 3 ? [`only ${width.toFixed(2)} mm wide, may be fragile`] : [];
    return {
      id, label, count,
      stem: `${o.points}pt_${id}`,
      spec: { width, body, contours: [], warnings },
      params: {
        height: o.height, relief: 0, draft: 0, footChamfer: o.footChamfer,
        nick: o.nick, nickRadius: o.nickRadius, nickHeight: o.nickHeight,
      },
    };
  });
}

/**
 * Strips are modelled lying on their side, so the printer's layers set the
 * thickness: x = length, y = height of the strip, z = thickness.
 * @param o  thicknesses (points), picas (length), height (mm), count
 */
export function leadItems(o) {
  const length = o.picas * PICA_MM;
  return o.thicknesses.map((points) => {
    const thickness = points * POINT_MM;
    const warnings = thickness < 0.6 ? ['thinner than most printers can make well'] : [];
    return {
      id: `lead${points}`,
      label: `${leadName(points)}, ${o.picas} picas`,
      count: o.count,
      stem: `lead_${points}pt_${o.picas}pc`,
      spec: { width: length, body: o.height, contours: [], warnings, thickness },
      params: { height: thickness, relief: 0, draft: 0, footChamfer: 0, nick: false, nickRadius: 0, nickHeight: 0 },
    };
  });
}

export const spacingHeight = (inches) => inches * INCH_MM;
