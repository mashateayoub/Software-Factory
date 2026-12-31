import { rename, rm, writeFile } from 'node:fs/promises';
import { promiseOrCallback } from './callback.js';
import { loadItem } from './catalog.js';
import { renderLabel } from './render.js';

/** `load` answers with a promise or, the old way, through its callback. */
function callLoad(load, sku) {
  return new Promise((resolve, reject) => {
    const answer = load(sku, (err, item) => (err ? reject(err) : resolve(item)));
    if (typeof answer?.then === 'function') answer.then(resolve, reject);
  });
}

/** The items in the order of `skus`, null for a missing one that may be skipped. */
async function loadAll(skus, load, { concurrency, skipMissing, onProgress }) {
  const items = new Array(skus.length);
  let next = 0;
  let done = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < skus.length) {
      const i = next++;
      try {
        items[i] = await callLoad(load, skus[i]);
      } catch (err) {
        if (!(skipMissing && err?.code === 'ITEM_NOT_FOUND')) {
          failed = true;
          throw err;
        }
        items[i] = null;
      }
      if (failed) return;
      onProgress?.(++done, skus.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency || 4, skus.length) }, worker));
  return items;
}

/** The file is complete or untouched. */
async function replaceFile(file, text) {
  const temp = `${file}.tmp`;
  try {
    await writeFile(temp, text);
    await rename(temp, file);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

async function writeLabels(dir, skus, outFile, options) {
  const items = await loadAll(skus, options.load || ((sku) => loadItem(dir, sku)), options);
  const labels = skus.flatMap((sku, i) => (items[i] === null ? [] : [renderLabel(sku, items[i])]));
  await replaceFile(outFile, labels.join(''));
  return { file: outFile, labels: labels.length, missing: skus.filter((_, i) => items[i] === null) };
}

export function exportLabels(dir, skus, outFile, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  const check = () => {
    if (!Array.isArray(skus)) throw new TypeError('skus must be a list');
    if (typeof outFile !== 'string') throw new TypeError('outFile must be a text');
  };
  return promiseOrCallback(callback, check, () => writeLabels(dir, skus, outFile, options || {}));
}
