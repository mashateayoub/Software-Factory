# Town services

One installation for the offices of many small towns: hall bookings, permits, playground inspections, the library
and more. Python 3.11, SQLite, no packages.

    python3 -m unittest discover -s tests -t .      run the tests
    python3 -m civic.cli <database> <town> <module> <status>      list records

- `civic/core`: database, sessions, errors, texts and dates.
- `civic/<module>`: one kind of record. Every module has the same files:
  - `model.py`: the table and its states
  - `queries.py`: all SQL of the module
  - `service.py`: rules; works for the person in a `Session`
  - `views.py`: what the web pages and lists show
- `civic/registry.py` names all modules.

Read [docs/tenancy.md](docs/tenancy.md) before you touch a query.
