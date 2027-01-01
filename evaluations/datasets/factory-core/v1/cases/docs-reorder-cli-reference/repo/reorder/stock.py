import csv
from collections import namedtuple
from datetime import date, timedelta

WARN_DAYS = 7
SMALLEST_ORDER = 1

Good = namedtuple("Good", "item supplier on_hand per_day pack expires")
Order = namedtuple("Order", "item supplier packs pieces")
Expiring = namedtuple("Expiring", "item expires state")


class BadLine(Exception):
    pass


def read(path):
    goods = []
    with open(path, encoding="utf-8", newline="") as f:
        rows = csv.DictReader(f)
        for row in rows:
            try:
                goods.append(
                    Good(
                        row["item"],
                        row["supplier"],
                        int(row["on_hand"]),
                        int(row["per_day"]),
                        int(row["pack"]),
                        date.fromisoformat(row["expires"]) if row["expires"] else None,
                    )
                )
            except (KeyError, TypeError, ValueError):
                raise BadLine(f"line {rows.line_num} is wrong") from None
    return goods


def has_expired(good, today):
    return good.expires is not None and good.expires < today


def orders(goods, today, min_packs=None, days=21):
    """Orders that make the stock last for `days`, in full packs, by item."""
    smallest = SMALLEST_ORDER if min_packs is None else min_packs
    result = []
    for good in goods:
        on_hand = 0 if has_expired(good, today) else good.on_hand
        packs = max(0, -(-(good.per_day * days - on_hand) // good.pack))
        if packs >= smallest:
            result.append(Order(good.item, good.supplier, packs, packs * good.pack))
    return sorted(result)


def expiring(goods, today, within):
    """Goods that have expired or expire in the next `within` days, the oldest first."""
    last = today + timedelta(days=within)
    rows = [
        Expiring(g.item, g.expires, "expired" if has_expired(g, today) else "expires")
        for g in goods
        if g.expires is not None and g.expires <= last and g.on_hand > 0
    ]
    return sorted(rows, key=lambda r: (r.expires, r.item))
