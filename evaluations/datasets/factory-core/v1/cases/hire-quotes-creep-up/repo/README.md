# hire

Makes quotes for the hire of machines. The desk program of a depot starts in the morning and answers all quote requests of the day.

```python
from hire import Catalogue, build_quote

catalogue = Catalogue("data/catalogue.json")
quote = build_quote(catalogue, "mini-digger", date(2026, 3, 2), 3, ["delivery"])
print(quote.total)  # cents
```

`python3 -m hire data/catalogue.json data/requests.jsonl` prints one line per request of a file.

## Prices

All amounts are in cents.

- **Hire.** An item has tiers. The tier with the highest `from_day` that is not above the number of days gives the price per day, for all days of the hire.
- **Season.** A hire that starts in May, June, July, August or September costs 15 % more per day. The price per day is rounded to a whole cent, half a cent up.
- **Extras.** Some extras are always part of an item (`included`) and are on every quote for it, first and in the order of the catalogue. The customer can add others (`optional`), which follow in the order they were asked for. Extras have a price per hire, not per day, and are not seasonal. An extra is on a quote only once, also when somebody asks for it twice.
- **Long hires.** From 14 days on, `delivery` costs nothing. It stays on the quote with the amount 0.

## The catalogue

The file is on a share that depots lose now and then. It is read once, when the first item is needed; after that quotes go on working without it. A new catalogue is used after the next start.
