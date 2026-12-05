// Building the solid. x = set width, y = body (+y is the top of the letter),
// z = height, feet at z = 0 and printing face at z = type height.

export const SORT_DEFAULTS = {
  relief: 1.5,        // face above shoulder
  draft: 15,          // slope of letter sides, degrees from vertical
  step: 0.1,          // layer used to build the slope
  footChamfer: 0.4,
  nick: true,
  nickRadius: 0.9,
  nickHeight: 7,
};

/**
 * @param wasm  an initialised manifold-3d module
 * @param spec  from sortSpec()
 * @param p     height, minFeature, plus the SORT_DEFAULTS fields
 * @returns { positions: Float32Array (9 per triangle), thin: polygons, volume }
 */
export function buildSort(wasm, spec, p) {
  const { Manifold, CrossSection } = wasm;
  const made = [];
  const keep = (object) => { made.push(object); return object; };

  try {
    const { width: W, body: B } = spec;
    // mirrored, so that it prints the right way round
    const mirrored = spec.contours.map((c) => c.map(([x, y]) => [W - x, y]));
    const face = keep(CrossSection.ofPolygons(mirrored, 'NonZero'));
    const footprint = keep(CrossSection.square([W, B]));

    const shoulder = p.height - p.relief;
    const c = Math.min(p.footChamfer, W / 4, B / 4);
    const corners = (inset, z) => [
      [inset, inset, z], [W - inset, inset, z], [W - inset, B - inset, z], [inset, B - inset, z]];
    let block = keep(Manifold.hull([...corners(c, 0), ...corners(0, c), ...corners(0, shoulder)]));

    if (p.nick) {
      // a groove on the side below the foot of the letter
      const radius = Math.min(p.nickRadius, B * 0.07);
      const rod = keep(Manifold.cylinder(W + 2, radius, radius, 32));
      const turned = keep(rod.rotate([0, 90, 0]));
      const placed = keep(turned.translate([-1, 0, p.nickHeight]));
      block = keep(block.subtract(placed));
    }

    // sloped sides: a stack of thin slabs, each a little narrower than the one below
    const layers = Math.max(1, Math.round(p.relief / p.step));
    const rise = p.relief / layers;
    const spread = rise * Math.tan((p.draft * Math.PI) / 180);
    const parts = [block];
    for (let k = 0; k < layers; k++) {
      const grow = (layers - 1 - k) * spread;
      const outline = grow > 0 ? keep(face.offset(grow, 'Round', 2, 12)) : face;
      const clipped = keep(outline.intersect(footprint));
      if (clipped.isEmpty()) continue;
      // each slab dips slightly into the one below so they fuse
      const slab = keep(clipped.extrude(rise + 0.002));
      parts.push(keep(slab.translate([0, 0, shoulder + k * rise - 0.002])));
    }
    const solid = keep(Manifold.union(parts));

    const mesh = solid.getMesh();
    return {
      positions: triangleSoup(mesh),
      volume: solid.volume(),
      thin: thinParts(wasm, spec, p.minFeature, keep),
    };
  } finally {
    for (const object of made) object.delete();
  }
}

/** Nine numbers per triangle, without the zero-size ones that rounding creates. */
function triangleSoup({ triVerts, vertProperties, numProp }) {
  const positions = new Float32Array(triVerts.length * 3);
  let used = 0;
  for (let t = 0; t < triVerts.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((i) => {
      const at = triVerts[t + i] * numProp;
      return [vertProperties[at], vertProperties[at + 1], vertProperties[at + 2]];
    });
    const same = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
    if (same(a, b) || same(b, c) || same(c, a)) continue;
    positions.set([...a, ...b, ...c], used);
    used += 9;
  }
  return positions.slice(0, used);
}

/** Parts of the face narrower than the printer's smallest line (unmirrored). */
function thinParts(wasm, spec, minFeature, keep) {
  if (!minFeature) return [];
  const face = keep(wasm.CrossSection.ofPolygons(spec.contours, 'NonZero'));
  const r = minFeature / 2;
  const shrunk = keep(face.offset(-r, 'Round', 2, 24));
  const opened = keep(shrunk.offset(r, 'Round', 2, 24));
  const lost = keep(face.subtract(opened));
  const found = [];
  for (const piece of lost.decompose()) {
    keep(piece);
    // ignore the slivers that rounding takes off every sharp corner
    if (piece.area() > minFeature * minFeature) found.push(...piece.toPolygons());
  }
  return found;
}
