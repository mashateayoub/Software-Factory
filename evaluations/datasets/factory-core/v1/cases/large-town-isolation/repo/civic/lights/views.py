"""How lights appear in lists."""
from ..core.text import table

HEADER = ("number", "street", "watts", "led")


def line(r):
    return (r["number"], r["street"], r["watts"], "yes" if r["led"] else "")


def as_table(records):
    return table(HEADER, [line(r) for r in records])
