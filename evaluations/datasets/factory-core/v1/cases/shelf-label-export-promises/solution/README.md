# Shelf labels

Writes the labels for the shelves of a warehouse into one text file, which the label printer takes. Node.js, no
packages. The items are JSON files, one per stock number (`items/A-100.json`).

```bash
node bin/labels.js items labels.txt A-100 A-200 --skip-missing
npm test
```

## Functions (`src/index.js`)

All of them return a promise. The old form with a callback `(err, result)` as the last argument still works and returns
nothing; new code should not use it.

- `loadItem(dir, sku)` gives the item. A missing file is an error with `code` `ITEM_NOT_FOUND`, a file that is
  not JSON or has no `name` one with `ITEM_INVALID`. Both have the stock number in `sku`.
- `exportLabels(dir, skus, outFile, [options])` writes the labels in the order of `skus` and gives
  `{ file, labels, missing }`: the path, the number of labels, and the stock numbers that were left out.
- `runNightly(configFile)` runs the exports of a JSON file one after the other and gives
  `{ ok: [name], failed: [{ name, code }] }`. A failed export does not stop the next one.

Options of `exportLabels`:

- `concurrency`: how many items are loaded at the same time, 4 if not given.
- `skipMissing`: leave out items that do not exist (`ITEM_NOT_FOUND`) and name them in `missing`, in the order of `skus`.
  Without it the first missing item is an error.
- `onProgress(done, total)`: called after each item, also a missing one.
- `load(sku, callback)`: where items come from, instead of the files in `dir`. It returns a promise or calls the callback.

What other programs rely on:

- The callback is called exactly once, and never before the function has returned.
- Wrong arguments are a mistake of the programmer: the promise is rejected with a `TypeError`. With a callback, the
  function throws it at once and does not use the callback.
- What the callback throws is not caught here. It reaches `process.on('uncaughtException')`.
- After the first error no further item is loaded.
- `outFile` is complete or untouched: the labels are written to `<outFile>.tmp` first, and that file never stays behind.
