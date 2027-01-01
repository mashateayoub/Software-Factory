# receivables

What our customers owe us, from an export of the bookkeeping.

```
node src/main.js balance data/2026.json
node src/main.js invoice data/2026.json R-1002
node src/main.js ageing data/2026.json --as-of 2026-03-31
```

- `balance <file>` lists the balance of every customer that has any entry, by name.
- `invoice <file> <number>` shows one invoice and the entries that name it.
- `ageing <file> --as-of <date>` shows, as CSV, what every customer owes on a day and how late it is.

Reports go to standard output. A wrong command line gives a message on standard error and the exit code 2; a file that cannot be read or is not valid gives a message and the exit code 1.

## The file

```json
{
  "entries": [
    { "type": "invoice", "number": "R-1001", "customer": "Bakery Nord", "date": "2026-01-12", "due": "2026-02-11", "cents": 48000 },
    { "type": "payment", "number": "P-201", "customer": "Bakery Nord", "date": "2026-02-09", "cents": 48000, "invoice": "R-1001" },
    { "type": "credit", "number": "C-17", "customer": "Bakery Nord", "date": "2026-02-20", "cents": 2500 }
  ]
}
```

- Entries are in the order in which they were typed in, which is not the order of their dates.
- `cents` is always positive. Invoices add to what a customer owes; payments and credits (money we gave back on paper, for example for broken goods) reduce it.
- A payment or a credit can name the invoice it is for. Many do not: customers forget the number.
- Dates are `YYYY-MM-DD`. Every number occurs once.

## Ageing

The report knows only the entries dated on or before the day. Payments and credits pay the invoice they name, if that is an invoice of the same customer. Everything else, and what is too much for that invoice, pays the customer's open invoices, the one that is due first at the start. Money that no invoice needs is in the column `credit`; `total` is what is open minus that credit.

An invoice is `not due` up to and including its due date, then it is in `1-30`, `31-60` or `over 60` by the number of days since. Customers with nothing open and no credit are left out. Amounts have no thousands separators.
