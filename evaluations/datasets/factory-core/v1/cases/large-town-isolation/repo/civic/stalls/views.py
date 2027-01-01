"""How stalls appear in lists."""
from ..core.text import table

HEADER = ("place", "metres", "trader", "paid until")


def line(r):
    return (r["place"], r["metres"], r["trader"], r["paid_until"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
