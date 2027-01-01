"""How defects appear in lists."""
from ..core.text import table

HEADER = ("id", "kind", "street", "since", "status")


def line(r):
    return (r["id"], r["kind"], r["street"], r["reported_on"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
