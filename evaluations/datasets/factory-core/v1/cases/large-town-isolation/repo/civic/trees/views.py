"""How trees appear in lists."""
from ..core.text import table

HEADER = ("number", "species", "street", "status")


def line(r):
    return (r["number"], r["species"], r["street"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
