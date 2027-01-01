# Purchasing reports of a coffee roastery

`purchasing/schema.sql` is the database (SQLite). `purchasing/scorecard.py` makes the supplier scorecard, which the
buyers take into the yearly talks. What every column means is written down in [docs/scorecard.md](docs/scorecard.md).

```bash
python3 -m purchasing data.db 2026-01-01 2026-03-31 --as-of 2026-04-10   # prints the scorecard as CSV
python3 -m unittest discover -s tests -t .
```
