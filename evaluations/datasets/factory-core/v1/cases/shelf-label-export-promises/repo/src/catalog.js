import { readFile } from 'node:fs';
import { join } from 'node:path';

export class ItemError extends Error {
  constructor(code, sku, message) {
    super(message);
    this.name = 'ItemError';
    this.code = code;
    this.sku = sku;
  }
}

export function loadItem(dir, sku, callback) {
  if (typeof dir !== 'string') throw new TypeError('dir must be a text');
  if (typeof sku !== 'string') throw new TypeError('sku must be a text');
  if (typeof callback !== 'function') throw new TypeError('callback must be a function');
  readFile(join(dir, `${sku}.json`), 'utf8', function (err, text) {
    if (err) {
      if (err.code === 'ENOENT') return callback(new ItemError('ITEM_NOT_FOUND', sku, `no item ${sku}`));
      return callback(err);
    }
    let item;
    try {
      item = JSON.parse(text);
    } catch {
      return callback(new ItemError('ITEM_INVALID', sku, `item ${sku} is not JSON`));
    }
    if (!item || typeof item.name !== 'string') {
      return callback(new ItemError('ITEM_INVALID', sku, `item ${sku} has no name`));
    }
    callback(null, item);
  });
}
