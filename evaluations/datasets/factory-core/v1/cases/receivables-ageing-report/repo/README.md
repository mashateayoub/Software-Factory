# receivables

What our customers owe us, from an export of the bookkeeping.

```
node src/main.js balance data/2026.json
node src/main.js invoice data/2026.json R-1002
```

- `balance <file>` lists the balance of every customer that has any entry, by name.
- `invoice <file> <number>` shows one invoice and the entries that name it.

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
