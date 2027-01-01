"""How containers appear in lists."""
from ..core.text import table

HEADER = ("place", "kind", "full", "emptied")


def line(r):
    return (r["place"], r["kind"], f"{r['percent_full']} %", r["emptied_on"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
