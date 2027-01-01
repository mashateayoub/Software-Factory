# parts-counter

The stock of the spare-parts counter of a bicycle workshop.

```js
import { FileLog } from './src/log.js';
import { Stock } from './src/stock.js';

const stock = new Stock(new FileLog('var/stock.log'));
stock.receive('chain-11s', 20);
stock.ship('order-81', 'chain-11s', 2);
stock.onHand('chain-11s'); // 18
```

## How it works

Nothing is stored but the log: one JSON object per line for everything that happened. A `Stock` reads the log when it is made and adds a line for each change. The program is restarted every night, and the log is all it has then.

- `receive(part, quantity)` puts parts on the shelf.
- `ship(order, part, quantity)` takes them off. An order can use its own hold, which gets smaller by what was shipped, but not the parts that are held for others.
- `onHand(part)` is what lies on the shelf. `parts()` lists the parts that ever came in, by name.
- `hold(order, part, quantity, minutes)` keeps parts for an order, for 30 minutes if nothing else is said. It returns `{ order, part, quantity, until }`; from `until` (milliseconds) on, the hold is over. An order has one hold on a part: a new one replaces it.
- `release(order, part)` ends a hold early.
- `holds(part)` lists the holds that are not over, the one that ends first at the start.
- `available(part)` is what can be promised to somebody: what is on the shelf and not held.
- `shelfList(stock)` in `src/shelf-list.js` is the list for the yearly count.

The rules:

- A change that is refused throws a `StockError` with a `code` (`short`: not enough parts; `bad-quantity`: not a whole number of at least 1). It changes nothing and writes nothing to the log.
- The log is only added to. Lines written by older versions of the program must stay readable for good.
- The clock is given to the stock: `new Stock(log, { now })`, where `now()` returns milliseconds like `Date.now`, which is the default. Every line has the time in `at`.
