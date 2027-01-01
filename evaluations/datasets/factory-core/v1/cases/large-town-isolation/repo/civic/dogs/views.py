"""How dogs appear in lists."""
from ..core.text import table

HEADER = ("tag", "name", "owner", "paid")


def line(r):
    return (r["tag"], r["name"], r["owner"], r["paid_year"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
