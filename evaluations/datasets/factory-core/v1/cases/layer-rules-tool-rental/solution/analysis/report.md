# Architecture of the tool rental service

Six imports break a rule, three groups of files import each other in a circle, and four files keep the domain
from moving.

## Rule violations

| Rule | File                            | Imports                   | What to do                                                    |
| ---- | ------------------------------- | ------------------------- | ------------------------------------------------------------- |
| R1   | `src/domain/damage.js`          | `src/infra/price-list.js` | pass the repair price in as an argument                       |
| R2   | `src/app/overdue-report.js`     | `src/infra/json-store.js` | let the container open the archive store (it is a dynamic import) |
| R3   | `src/infra/mail-outbox.js`      | `src/app/quote.js`        | move `quoteText` to the domain, or build the text in the caller |
| R4   | `src/api/handlers/quotes.js`    | `src/domain/pricing.js`   | return the instalment from the use case                       |
| R5   | `src/shared/money.js`           | `src/domain/pricing.js`   | move `roundToFiveCents` to `money.js`                         |
| R6   | `src/app/export-deposits.js`    | `node:fs`                 | return the lines and write the file in `src/infra`            |

## Import cycles

1. `src/shared/money.js` and `src/domain/pricing.js`. Drop the re-export in `money.js`.
2. `src/app/quote.js`, `src/app/policies.js` and `src/app/book-rental.js`. These are two loops, and both use
   the import of `policies.js` in `quote.js`.
3. `src/domain/damage.js`, `src/infra/price-list.js`, `src/domain/index.js`, `src/domain/deposit.js` and
   `src/domain/settlement.js`. The way back into the domain is the `index.js`. Solving the R1 violation ends it.

## Moving the domain

Only `src/domain/damage.js` imports something from outside itself. `src/domain/deposit.js` needs it,
`src/domain/settlement.js` needs the deposit, and `src/domain/index.js` exports all three. Once the repair price
is an argument of `damageCharge`, all of the domain can move.
