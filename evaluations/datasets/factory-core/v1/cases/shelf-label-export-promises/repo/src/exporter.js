import { rename, unlink, writeFile } from 'node:fs';
import { loadItem } from './catalog.js';
import { renderLabel } from './render.js';

export function exportLabels(dir, skus, outFile, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  options = options || {};
  if (!Array.isArray(skus)) throw new TypeError('skus must be a list');
  if (typeof outFile !== 'string') throw new TypeError('outFile must be a text');
  if (typeof callback !== 'function') throw new TypeError('callback must be a function');

  const concurrency = options.concurrency || 4;
  const load =
    options.load ||
    function (sku, done) {
      loadItem(dir, sku, done);
    };
  const items = new Array(skus.length);
  let next = 0;
  let active = 0;
  let done = 0;
  let finished = false;

  function finish(err, result) {
    if (finished) return;
    finished = true;
    process.nextTick(callback, err, result);
  }

  function loadMore() {
    while (!finished && active < concurrency && next < skus.length) {
      start(next++);
    }
    if (!finished && done === skus.length) write();
  }

  function start(i) {
    active++;
    load(skus[i], function (err, item) {
      if (finished) return;
      active--;
      if (err && !(options.skipMissing && err.code === 'ITEM_NOT_FOUND')) return finish(err);
      items[i] = err ? null : item;
      done++;
      if (options.onProgress) options.onProgress(done, skus.length);
      loadMore();
    });
  }

  function write() {
    const labels = [];
    const missing = [];
    for (let i = 0; i < skus.length; i++) {
      if (items[i] === null) missing.push(skus[i]);
      else labels.push(renderLabel(skus[i], items[i]));
    }
    const temp = `${outFile}.tmp`;
    writeFile(temp, labels.join(''), function (err) {
      if (err) return discard(temp, err);
      rename(temp, outFile, function (err) {
        if (err) return discard(temp, err);
        finish(null, { file: outFile, labels: labels.length, missing: missing });
      });
    });
  }

  function discard(temp, err) {
    unlink(temp, function () {
      finish(err);
    });
  }

  loadMore();
}
