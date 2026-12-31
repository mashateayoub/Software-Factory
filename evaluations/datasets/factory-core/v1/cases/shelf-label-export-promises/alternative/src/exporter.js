import { promises as fs } from 'node:fs';
import { callbackify, promisify } from 'node:util';
import { loadItem } from './catalog.js';
import { renderLabel } from './render.js';

function check(skus, outFile) {
  if (!Array.isArray(skus)) throw new TypeError('skus must be a list');
  if (typeof outFile !== 'string') throw new TypeError('outFile must be a text');
}

const viaCallback = (load, onError) =>
  promisify((sku, callback) => {
    // Heard of at once, not only when the promise is looked at again.
    const answer = (err, item) => {
      if (err) onError(err);
      callback(err, item);
    };
    const calls = [];
    let deliver = (args) => calls.push(args);
    let returned;
    try {
      returned = load(sku, (...args) => deliver(args));
    } catch (err) {
      answer(err);
      return;
    }
    if (returned instanceof Promise) {
      deliver = () => {};
      returned.then((item) => answer(null, item), answer);
    } else {
      deliver = (args) => answer(...args);
      if (calls.length) answer(...calls[0]);
    }
  });

async function run(dir, skus, outFile, options) {
  check(skus, outFile);
  const { concurrency = 4, skipMissing = false, onProgress = () => {} } = options ?? {};
  let failed = false;
  const stop = (err) => {
    if (!skipMissing || err.code !== 'ITEM_NOT_FOUND') failed = true;
  };
  const load = options?.load ? viaCallback(options.load, stop) : (sku) => loadItem(dir, sku);

  const texts = new Map();
  const running = new Set();
  let done = 0;
  // The loop itself starts the loads, so nothing can start any more once it was left with an error.
  for (const [i, sku] of skus.entries()) {
    const one = (async () => {
      try {
        texts.set(i, renderLabel(sku, await load(sku)));
      } catch (err) {
        if (!skipMissing || err.code !== 'ITEM_NOT_FOUND') throw err;
      }
      running.delete(one);
      onProgress(++done, skus.length);
    })();
    running.add(one);
    one.catch(() => {});
    if (failed) break;
    if (running.size >= concurrency) await Promise.race(running);
  }
  await Promise.all(running);

  const kept = skus.map((_, i) => i).filter((i) => texts.has(i));
  const temp = `${outFile}.tmp`;
  let moved = false;
  try {
    await fs.writeFile(temp, kept.map((i) => texts.get(i)).join(''));
    await fs.rename(temp, outFile);
    moved = true;
  } finally {
    if (!moved) await fs.unlink(temp).catch(() => {});
  }
  return { file: outFile, labels: kept.length, missing: skus.filter((_, i) => !texts.has(i)) };
}

export function exportLabels(dir, skus, outFile, ...rest) {
  const callback = typeof rest.at(-1) === 'function' ? rest.pop() : undefined;
  if (!callback) return run(dir, skus, outFile, rest[0]);
  check(skus, outFile);
  callbackify(run)(dir, skus, outFile, rest[0], callback);
}
