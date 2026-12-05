// Saving the controls into settings.json and putting them back.
import { unzipSync, strFromU8 } from '../vendor/fflate/browser.js';

const APP = 'movable-type-generator';
const VERSION = 2;

const controlsIn = (form) => [...form.querySelectorAll('input[id], select[id], textarea[id]')]
  .filter((e) => e.type !== 'file');
const toggles = (element) => element.type === 'checkbox' || element.type === 'radio';

export function collect(form, extra) {
  return {
    app: APP,
    version: VERSION,
    controls: Object.fromEntries(
      controlsIn(form).map((e) => [e.id, toggles(e) ? e.checked : e.value])),
    ...extra,
  };
}

/** Accepts settings.json itself or a downloaded zip that holds it. */
export async function readRecord(file) {
  let bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    bytes = unzipSync(bytes, { filter: (f) => f.name === 'settings.json' })['settings.json'];
    if (!bytes) throw new Error('That zip has no settings.json in it.');
  }
  let record;
  try {
    record = JSON.parse(strFromU8(bytes));
  } catch {
    throw new Error('That is not a settings file.');
  }
  if (record?.app !== APP || typeof record.controls !== 'object') {
    throw new Error(record?.bodyMm
      ? 'Those settings were saved by an earlier version and cannot be loaded.'
      : 'That is not a settings file from this app.');
  }
  return record;
}

/** Only fills controls that exist on the form. */
export function apply(form, controls) {
  for (const element of controlsIn(form)) {
    const value = controls[element.id];
    if (toggles(element)) {
      if (typeof value === 'boolean') element.checked = value;
    } else if (typeof value === 'string') {
      element.value = value;
    }
  }
}
