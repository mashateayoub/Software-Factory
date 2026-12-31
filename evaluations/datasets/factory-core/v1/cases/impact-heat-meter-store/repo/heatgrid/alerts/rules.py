"""When a reading is worth a message."""


def silent(last_at, today, days=2):
    """`last_at` is a time such as 2026-01-31T23:45, `today` a date."""
    from datetime import date

    return last_at is None or (date.fromisoformat(today) - date.fromisoformat(last_at[:10])).days > days


def jumped(before, after, limit=400.0):
    return after < before or after - before > limit
