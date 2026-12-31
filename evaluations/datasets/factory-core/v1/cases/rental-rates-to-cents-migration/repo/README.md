# Tool rental desk

The database of a shop that rents out tools. Python 3 and its `sqlite3` module, nothing else.

```bash
python3 -m unittest discover -s tests -t .
```

- `migrations/NNN_name.sql`: the schema, one step per file. A file that is on `main` has already run in the shops, so
  it is never edited: a change is a new file with the next number.
- `rentals/db.py`: `connect(path)` opens a database, `migrate(conn)` runs the steps it does not have yet.
- `rentals/service.py`: what the desk program calls. Rates go in and come out as text with a dot (`"12.50"`).

## About the data

- The id of a rental is its number on the printed receipt. A number is never used twice, also not when the rental with
  the highest number was deleted.
- `payments` belong to a rental and are deleted with it.
- `rental_log` is written by a trigger when a tool comes back. The accountant reads it.
- Databases of the oldest shops were filled by an import from a spreadsheet, so `rentals` has rates such as `7`,
  `12,50` or ` 9.5 `, and an empty text where a date or a rate is not known.
