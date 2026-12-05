// Builds solids off the main thread so the page stays responsive.
import Module from '../vendor/manifold/manifold.js';
import { buildSort, faceOutline } from './sort.js';
import { composeArt } from './art.js';
import { makeZip } from './package.js';

const ready = Module().then((wasm) => { wasm.setup(); return wasm; });
const cache = new Map();
let layout = '';
let latestJob = 0;

const pause = () => new Promise((resolve) => setTimeout(resolve));

/** Solids are kept until the settings they were made with change. */
function build(wasm, next, { key, spec, params }) {
  if (next !== layout) {
    cache.clear();
    layout = next;
  }
  if (!cache.has(key)) cache.set(key, buildSort(wasm, spec, params));
  return cache.get(key);
}

const handlers = {
  async build(wasm, { job, items, ...message }) {
    latestJob = job;
    for (const item of items) {
      await pause();
      if (job !== latestJob) return;
      try {
        const { thin, tight, blocked } = build(wasm, message.layout, item);
        postMessage({ type: 'built', key: item.key, thin, tight, blocked });
      } catch (error) {
        postMessage({ type: 'failed', key: item.key, message: error.message });
      }
    }
  },

  async mesh(wasm, { item, ...message }) {
    const { positions, thin, tight, blocked } = build(wasm, message.layout, item);
    postMessage({ type: 'mesh', key: item.key, positions, thin, tight, blocked });
  },

  async art(wasm, { request, shapes, options }) {
    postMessage({ type: 'art', request, spec: composeArt(wasm, shapes, options) });
  },

  async export(wasm, { items, record, options }) {
    const finished = [];
    for (const [i, item] of items.entries()) {
      await pause();
      const { spec, params, stem, label, count } = item;
      // a lasercut face is glued on later, so its model is only the base
      const base = options.method === 'laser';
      const { positions } = buildSort(
        wasm,
        base ? { ...spec, contours: [] } : spec,
        { ...params, height: params.height - (base ? params.relief : 0), minFeature: 0, bit: 0 });
      finished.push({
        stem, label, count, positions,
        width: spec.width,
        body: spec.body,
        // outlines use the full-height face, whatever the solid is
        ...(options.method !== 'print' && {
          outline: faceOutline(wasm, spec),
          cut: faceOutline(wasm, spec, options.kerf / 2),
        }),
      });
      postMessage({ type: 'progress', done: i + 1, total: items.length });
    }
    const result = makeZip(finished, record, options);
    postMessage({ type: 'zip', ...result }, [result.zip.buffer]);
  },
};

onmessage = async ({ data }) => {
  try {
    await handlers[data.type](await ready, data);
  } catch (error) {
    postMessage({ type: 'error', during: data.type, request: data.request, message: error.message });
  }
};
