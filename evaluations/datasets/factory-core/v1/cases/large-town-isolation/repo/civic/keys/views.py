"""How keys appear in lists."""
from ..core.text import table

HEADER = ("door", "copy", "holder", "since")


def line(r):
    return (r["door"], r["copy"], r["holder"], r["since"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
