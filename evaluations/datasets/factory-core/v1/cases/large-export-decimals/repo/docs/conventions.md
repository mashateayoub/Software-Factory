# Conventions

## Units

- **Amounts** are whole numbers in the smallest unit of their currency, next to a field with the currency:
  `{ total: 1250, currency: 'EUR' }` is 12.50 EUR and `{ total: 1250, currency: 'JPY' }` is 1250 yen.
  `src/core/money.js` knows how many decimals a currency has.
- Fields that end in `EurCents` are always euros, whatever the currency of the record is.
- **Percentages** are basis points and end in `Bp`: 1250 is 12.50 %.
- **Weights** are grams, **temperatures** tenths of a degree.
- **Dates** are ISO dates (`2026-03-31`), without a time zone.

## CSV exports

- Separated by semicolons, one header line, lines end with `\n`.
- Amounts are written in the main unit with a point and exactly the decimals of the currency, without the name
  of the currency: `12.50`, `1250`, `12.345`. The currency has a column of its own.
- Partners read the files with programs. Do not change the names or the order of columns.
