"""How permits appear in lists."""
from ..core.text import table

HEADER = ("number", "kind", "applicant", "street", "status")


def line(r):
    return (r["number"], r["kind"], r["applicant"], r["street"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
