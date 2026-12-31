"""How parking appear in lists."""
from ..core.text import table

HEADER = ("plate", "zone", "until", "status")


def line(r):
    return (r["plate"], r["zone"], r["valid_until"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
