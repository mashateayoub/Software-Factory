# till-rates

Exchange rates for the till of a border shop. Node.js, no packages.

`createRates({ fetchRate, ttlMs, now })` gives `get(currency)` and `clear()`. `fetchRate(currency)` asks the bank.
A rate is kept for `ttlMs` after it arrived.

```bash
npm test
```
