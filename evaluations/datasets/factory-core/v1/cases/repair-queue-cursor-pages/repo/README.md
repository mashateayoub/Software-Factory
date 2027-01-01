# Repair requests of a housing association

Tenants report repairs, every team works through its queue. Python 3 and SQLite, no packages.

```bash
python3 -m unittest discover -s tests -t .
python3 -m repairs.plan        # shows what the first page of a big queue costs
```

- `repairs/db.py`: `connect(path)` opens a database, `migrate(conn)` brings its schema up to date. Every entry of
  `MIGRATIONS` has run in production; a change is a new entry at the end.
- `repairs/queue.py`: the queue of a team, page by page.
- `repairs/api.py`: `handle(conn, url)` answers a GET request of the app with a status and a JSON-ready body.
- `repairs/plan.py`: `measure(conn, call)` shows the query plans and the number of SQLite steps of a call.

## The queue

A request waits in the queue of its team while its state is `new` or `planned`. The most urgent comes first (3 is
urgent, 1 can wait), then the earliest `due_on`, and requests without a due date after those with one. When all of that
is equal, the lower id comes first. A request that somebody reported on the stairs has no tenant (`"tenant": null`).

## Speed

Teams keep all their finished requests: some have hundreds of thousands, next to a few thousand waiting ones.
