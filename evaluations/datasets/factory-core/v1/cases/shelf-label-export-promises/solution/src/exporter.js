import { rename, rm, writeFile } from 'node:fs/promises';
import { promiseOrCallback } from './callback.js';
import { loadItem } from './catalog.js';
import { renderLabel } from './render.js';

/** `load` answers with a promise or, the old way, through its callback. */
function callLoad(load, sku, onError) {
  return new Promise((resolve, reject) => {
    // The caller hears of an error at once: a promise would tell it only later, after further loads had started.
    const fail = (err) => {
      onError(err);
      reject(err);
    };
    const settle = (err, item) => (err ? fail(err) : resolve(item));
    // Which of the two counts is only known once load has returned, so an answer given before that waits.
    let returned = false;
    let promised = false;
    let early;
    let answer;
    try {
      answer = load(sku, (...args) => {
        if (!returned) early = args;
        else if (!promised) settle(...args);
      });
    } catch (err) {
      fail(err);
      return;
    }
    returned = true;
    promised = typeof answer?.then === 'function';
    if (promised) answer.then(resolve, fail);
    else if (early) settle(...early);
  });
}

/** The items in the order of `skus`, null for a missing one that may be skipped. */
async function loadAll(skus, load, { concurrency, skipMissing, onProgress }) {
  const items = new Array(skus.length);
  let next = 0;
  let done = 0;
  let failed = false;
  const mayBeSkipped = (err) => skipMissing && err?.code === 'ITEM_NOT_FOUND';
  const stop = (err) => {
    if (!mayBeSkipped(err)) failed = true;
  };
  const worker = async () => {
    while (!failed && next < skus.length) {
      const i = next++;
      try {
        items[i] = await callLoad(load, skus[i], stop);
      } catch (err) {
        if (!mayBeSkipped(err)) throw err;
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
