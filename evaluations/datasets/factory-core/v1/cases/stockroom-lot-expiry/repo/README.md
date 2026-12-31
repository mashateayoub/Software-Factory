# stockroom

Keeps the lots of a small medical store in one SQLite file. Python 3.11, no packages.

```
python3 -m stockroom --db stock.db receive GAUZE-10 40 --on 2026-03-02
python3 -m stockroom --db stock.db lots GAUZE-10
python3 -m stockroom --db stock.db issue GAUZE-10 15 --on 2026-03-09
python3 -m stockroom --db stock.db on-hand GAUZE-10
python3 -m stockroom --db stock.db split 1 5
python3 -m stockroom --db stock.db history GAUZE-10
python3 -m stockroom --db stock.db export lots.csv
python3 -m stockroom --db stock.db import lots.csv
```

- A **lot** is a quantity of one article that arrived on one day. Lots that are used up stay in the file but are no longer shown, counted or exported.
- `issue` takes from the lot that arrived first, and from the next ones when that is not enough. It prints one line for each lot it took from. When there is not enough stock, nothing is taken.
- `split LOT QUANTITY` moves a part of a lot into a new lot, for example when a part goes to another shelf.
- `--on` is the day of the movement; it is today when it is left out.
- `import` adds the lots of a CSV file. When one row is wrong, no row is added.
- A command that cannot be done prints `error: ...` on standard error, changes nothing and ends with exit code 2.

The layers: `model.py` (what a lot is), `storage.py` (SQLite), `service.py` (the rules), `lotfile.py` (CSV), `cli.py`.

Tests: `python3 -m unittest`
