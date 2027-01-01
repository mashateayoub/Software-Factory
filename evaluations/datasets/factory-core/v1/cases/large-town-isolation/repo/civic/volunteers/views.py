"""How volunteers appear in lists."""
from ..core.text import table

HEADER = ("name", "skills", "hours")


def line(r):
    return (r["name"], r["skills"].strip(","), r["hours"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
