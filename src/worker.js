// Builds solids off the main thread so the page stays responsive.
import Module from '../vendor/manifold/manifold.js';
import { buildSort } from './sort.js';
import { makeZip } from './package.js';

const ready = Module().then((wasm) => { wasm.setup(); return wasm; });
const cache = new Map();
let config = '';
let latestJob = 0;

const pause = () => new Promise((resolve) => setTimeout(resolve));

function use(params) {
  const next = JSON.stringify(params);
  if (next !== config) {
    cache.clear();
    config = next;
  }
}

function build(wasm, key, spec, params) {
  if (!cache.has(key)) cache.set(key, buildSort(wasm, spec, params));
  return cache.get(key);
}

const handlers = {
  async build(wasm, { job, items, params }) {
    latestJob = job;
    use(params);
    for (const { key, spec } of items) {
      await pause();
      if (job !== latestJob) return;
      try {
        const { thin } = build(wasm, key, spec, params);
        postMessage({ type: 'built', job, key, thin });
      } catch (error) {
        postMessage({ type: 'failed', job, key, message: error.message });
      }
    }
  },

  async mesh(wasm, { key, spec, params }) {
    use(params);
    const { positions, thin } = build(wasm, key, spec, params);
    postMessage({ type: 'mesh', key, positions, thin });
  },

  async export(wasm, { items, params, record, bed }) {
    use(params);
    const sorts = new Map();
    const counts = new Map();
    for (const [i, { key, spec, count }] of items.entries()) {
      await pause();
      const { positions } = build(wasm, key, spec, params);
      sorts.set(spec.char, { positions, width: spec.width, body: spec.body });
      counts.set(spec.char, count);
      postMessage({ type: 'progress', done: i + 1, total: items.length });
    }
    const { zip, plates } = makeZip(sorts, counts, record, bed);
    postMessage({ type: 'zip', zip, plates }, [zip.buffer]);
  },
};

onmessage = async ({ data }) => {
  try {
    await handlers[data.type](await ready, data);
  } catch (error) {
    postMessage({ type: 'error', during: data.type, message: error.message });
  }
};
