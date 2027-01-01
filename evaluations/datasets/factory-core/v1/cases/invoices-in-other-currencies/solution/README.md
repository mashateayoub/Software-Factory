# invoice-book

Invoices and their payments in one JSON file, for a small workshop. Node 20, no packages.

```
node src/cli.js book.json add 2026-001 "Mill Lane Bakery" --issued 2026-03-01 --due 2026-03-31 --line "Oven repair|1|180.00" --line "Hinge|4|2.50"
node src/cli.js book.json show 2026-001
node src/cli.js book.json pay 2026-001 100.00 --on 2026-03-20
node src/cli.js book.json repeat 2026-001 2026-002 --issued 2026-04-01 --due 2026-04-30
node src/cli.js book.json add 2026-003 "Harbour Inn" --issued 2026-04-02 --due 2026-05-02 --line "Service|1|25000" --currency JPY
node src/cli.js book.json customers
node src/cli.js book.json summary --on 2026-04-10
node src/cli.js book.json export
```

- An invoice is in one currency: EUR (when `--currency` is left out), USD, JPY or KWD. Invoices from older files, which have no currency, are in EUR.
- Amounts are whole numbers of the smallest unit in the code and in the file: 18000 for 180.00 EUR, 1200 for 1200 JPY, 1250 for 1.250 KWD. People type and read them with a dot. Fewer decimals are fine when typing (`180`, `2.5`), more than the currency has are not.
- A payment is in the currency of its invoice. `pay ... --currency CODE` checks that.
- A `--line` is `text|quantity|unit price`.
- `repeat` makes a new invoice with the customer, the currency and the lines of another one, for work that comes back every month. Payments are not copied.
- `customers` prints one line for each customer and currency with something still to pay, by name and currency.
- `summary` prints, for each currency, what is open, and how much of that is overdue: the due day is over on the day `--on`. When all invoices are paid it prints `nothing open`.
- `export` prints a CSV file for the bookkeeper. The last column is the currency.
- A command that cannot be done prints `error: ...` on standard error, changes nothing and ends with exit code 2.

The layers: `money.js` (amounts as text), `invoice.js` (what an invoice is), `store.js` (the file), `service.js` (the rules), `export.js` (CSV), `cli.js`.

Tests: `npm test`
