# Findings

## Moving the domain

Blocked by one import, which spreads through three more files:

- src/domain/damage.js (direct, repair prices)
- src/domain/deposit.js (uses damage.js)
- src/domain/settlement.js (uses deposit.js)
- src/domain/index.js (exports them)

## Import cycles

### Prices and money
src/domain/pricing.js <-> src/shared/money.js

### Use cases
src/app/quote.js -> src/app/policies.js -> src/app/book-rental.js -> src/app/quote.js, and policies.js also uses quote.js directly.

### Repairs
src/infra/price-list.js -> src/domain/index.js -> src/domain/settlement.js -> src/domain/deposit.js -> src/domain/damage.js -> src/infra/price-list.js

## Rule violations

- src/domain/damage.js uses the price list of the repair shop (R1)
- src/app/overdue-report.js loads the JSON store at run time (R2)
- src/infra/mail-outbox.js takes a text from a use case (R3)
- src/api/handlers/quotes.js rounds with the domain (R4)
- src/shared/money.js exports a function of the domain (R5)
- src/app/export-deposits.js writes a file itself (R6)
