"""How inspections appear in lists."""
from ..core.text import table

HEADER = ("id", "day", "finding", "danger", "status")


def line(r):
    return (r["id"], r["day"], r["finding"], "yes" if r["danger"] else "", r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
