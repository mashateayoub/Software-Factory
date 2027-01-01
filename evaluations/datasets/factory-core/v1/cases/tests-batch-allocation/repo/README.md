# bakery-stock

Keeps track of batches of ingredients and decides from which batches an order is packed.

## Batches

```js
{ id: 'B-17', product: 'rye-flour', quantity: 40, expires: '2026-06-30', blocked: false }
```

`expires` is a date, or `null` for goods that do not expire. `blocked` may be left out; `true` means that the batch
waits for a quality check.

## Allocation

`allocate(batches, { product, quantity, shipOn })` in `src/allocate.js` returns

```js
{ ok: true, picks: [{ id: 'B-17', quantity: 25 }], missing: 0 }
```

1. Only batches of the ordered product are used.
2. Blocked batches are never used.
3. A batch can be used until the day before it expires: when `expires` is the same day as `shipOn`, it is not used.
4. The batch that expires first is used first. Batches that do not expire come last.
5. Of batches that expire on the same day, the smallest quantity is used first, so that shelves become empty. Batches
   with the same quantity too are used in the order in which they were given.
6. A batch is emptied before the next one is used, and `picks` lists the batches in the order of use. It never holds a pick of 0.
7. An order is packed completely or not at all. When there is not enough, the result is
   `{ ok: false, picks: [], missing: n }`, and `n` is the quantity that is missing.
8. A `quantity` that is not a whole number above 0 throws a `RangeError`.
9. `allocate` only proposes. Neither the list it was given nor the batches in it change; they are booked later with `take`.

## Booking

`take(batches, picks)` in `src/stock.js` returns new batches with the picks subtracted. Empty batches disappear.

Run the tests with `npm test`.
