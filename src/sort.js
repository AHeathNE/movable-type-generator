// Building the solid. x = set width, y = body (+y is the top of the letter),
// z = height, feet at z = 0 and printing face at z = p.height.

export const SORT_DEFAULTS = {
  relief: 1.5,        // face above shoulder
  draft: 15,          // slope of letter sides, degrees from vertical
  step: 0.1,          // layer used to build the slope
  footChamfer: 0.4,
  nick: true,
  nickRadius: 0.9,
  nickHeight: 7,
};

/** Runs `work`, then frees every geometry object it passed to `keep`. */
export function scoped(work) {
  const made = [];
  try {
    return work((object) => { made.push(object); return object; });
  } finally {
    for (const object of made) object.delete();
  }
}

const mirror = (spec) => spec.contours.map((c) => c.map(([x, y]) => [spec.width - x, y]));

/**
 * A raised face on a block, or a plain block when the spec has no contours
 * (spacing material and bases for lasercut faces).
 *
 * @param wasm  an initialised manifold-3d module
 * @param spec  { width, body, contours (unmirrored) }
 * @param p     SORT_DEFAULTS fields plus height; optional minFeature and bit
 * @returns { positions: Float32Array (9 per triangle), volume, thin, tight, blocked }
 *          tight is everything the bit leaves behind; blocked means more than
 *          rounded corners, somewhere it cannot get into at all
 */
export function buildSort(wasm, spec, p) {
  const { Manifold, CrossSection } = wasm;
  return scoped((keep) => {
    const { width: W, body: B } = spec;
    const raised = spec.contours.length > 0 && p.relief > 0;
    const shoulder = raised ? p.height - p.relief : p.height;
    if (shoulder <= 0) throw new Error('The face is deeper than the block is tall.');

    const c = Math.max(0, Math.min(p.footChamfer, W / 4, B / 4, shoulder / 4));
    const corners = (inset, z) => [
      [inset, inset, z], [W - inset, inset, z], [W - inset, B - inset, z], [inset, B - inset, z]];
    let block = keep(Manifold.hull([...corners(c, 0), ...corners(0, c), ...corners(0, shoulder)]));

    const radius = Math.min(p.nickRadius, B * 0.07);
    if (p.nick && p.nickHeight + radius < shoulder) {
      // a groove on the side below the foot of the letter
      const rod = keep(Manifold.cylinder(W + 2, radius, radius, 32));
      const turned = keep(rod.rotate([0, 90, 0]));
      const placed = keep(turned.translate([-1, 0, p.nickHeight]));
      block = keep(block.subtract(placed));
    }

    const parts = [block];
    if (raised) {
      // mirrored, so that it prints the right way round
      const face = keep(CrossSection.ofPolygons(mirror(spec), 'NonZero'));
      const footprint = keep(CrossSection.square([W, B]));
      // sloped sides: a stack of thin slabs, each a little narrower than the one below
      const slope = Math.tan((p.draft * Math.PI) / 180);
      const layers = slope > 0 ? Math.max(1, Math.round(p.relief / p.step)) : 1;
      const rise = p.relief / layers;
      for (let k = 0; k < layers; k++) {
        const grow = (layers - 1 - k) * rise * slope;
        const outline = grow > 0 ? keep(face.offset(grow, 'Round', 2, 12)) : face;
        const clipped = keep(outline.intersect(footprint));
        if (clipped.isEmpty()) continue;
        // each slab dips slightly into the one below so they fuse
        const slab = keep(clipped.extrude(rise + 0.002));
        parts.push(keep(slab.translate([0, 0, shoulder + k * rise - 0.002])));
      }
    }
    const solid = parts.length > 1 ? keep(Manifold.union(parts)) : block;

    return {
      positions: triangleSoup(solid.getMesh()),
      volume: solid.volume(),
      thin: thinParts(wasm, spec, p.minFeature),
      ...tightParts(wasm, spec, p.bit),
    };
  });
}

/**
 * The face as clean mirrored outlines, for cutting. `grow` widens it by that
 * many mm, to make up for the width a laser burns away.
 */
export function faceOutline(wasm, spec, grow = 0) {
  if (!spec.contours.length) return [];
  return scoped((keep) => {
    const face = keep(wasm.CrossSection.ofPolygons(mirror(spec), 'NonZero'));
    const footprint = keep(wasm.CrossSection.square([spec.width, spec.body]));
    let result = keep(face.intersect(footprint));
    if (grow) result = keep(result.offset(grow, 'Round', 2, 16));
    return result.toPolygons();
  });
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

/** Pieces of `shape` bigger than `smallest`, as polygons. */
function pieces(shape, smallest, keep) {
  const found = [];
  for (const piece of shape.decompose()) {
    keep(piece);
    if (piece.area() > smallest) found.push(...piece.toPolygons());
  }
  return found;
}

/** Parts of the face narrower than `size` (unmirrored). */
function thinParts(wasm, spec, size) {
  if (!size || !spec.contours.length) return [];
  return scoped((keep) => {
    const face = keep(wasm.CrossSection.ofPolygons(spec.contours, 'NonZero'));
    const shrunk = keep(face.offset(-size / 2, 'Round', 2, 24));
    const opened = keep(shrunk.offset(size / 2, 'Round', 2, 24));
    // ignore the slivers that rounding takes off every sharp corner
    return pieces(keep(face.subtract(opened)), size * size, keep);
  });
}

/** What a router bit of diameter `bit` leaves standing beside the face (unmirrored). */
function tightParts(wasm, spec, bit) {
  if (!bit || !spec.contours.length) return { tight: [], blocked: false };
  return scoped((keep) => {
    const face = keep(wasm.CrossSection.ofPolygons(spec.contours, 'NonZero'));
    const grown = keep(face.offset(bit / 2, 'Round', 2, 24));
    const closed = keep(grown.offset(-bit / 2, 'Round', 2, 24));
    const footprint = keep(wasm.CrossSection.square([spec.width, spec.body]));
    const left = keep(keep(closed.subtract(face)).intersect(footprint));
    return {
      tight: pieces(left, 0.002, keep),
      blocked: pieces(left, (bit * bit) / 4, keep).length > 0,
    };
  });
}
