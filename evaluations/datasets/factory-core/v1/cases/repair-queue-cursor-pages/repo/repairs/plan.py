"""What a call costs in the database: the plan of every query it runs, and its number of steps."""
from . import db
from .queue import queue_page

EVERY = 100


def measure(conn, call):
    """Run `call()`. Returns (its result, the lines of all query plans, about how many SQLite steps it took)."""
    statements, ticks = [], []
    conn.set_trace_callback(statements.append)
    conn.set_progress_handler(lambda: ticks.append(1), EVERY)
    try:
        result = call()
    finally:
        conn.set_trace_callback(None)
        conn.set_progress_handler(None, 0)
    lines = []
    for sql in statements:
        if sql.lstrip().upper().startswith(("SELECT", "WITH")):
            # A traced statement has its values filled in; any that are left count as NULL.
            lines += [row[3] for row in conn.execute("EXPLAIN QUERY PLAN " + sql)]
    return result, lines, len(ticks) * EVERY


def big_queue(conn, finished=20000, waiting=3000):
    """Team 1 of an empty, migrated database gets a long history and a long queue."""
    with conn:
        conn.execute("INSERT INTO tenants (id, name) VALUES (1, 'Flat 12')")
        conn.executemany(
            "INSERT INTO requests (team_id, tenant_id, title, state, urgency, due_on) VALUES (1, 1, 'Tap', ?, ?, ?)",
            [
                ("done" if i < finished else "new", 1 + i % 3, None if i % 4 else f"2026-05-{1 + i % 28:02d}")
                for i in range(finished + waiting)
            ],
        )


if __name__ == "__main__":
    connection = db.connect(":memory:")
    db.migrate(connection)
    big_queue(connection)
    _, plan, steps = measure(connection, lambda: queue_page(connection, 1))
    print("\n".join(plan))
    print(f"about {steps} steps")
