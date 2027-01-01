from dataclasses import dataclass

from .pricing import extra_prices, per_day, tiers_for


class UnknownExtra(ValueError):
    """The item cannot be hired with this extra."""


@dataclass(frozen=True)
class Line:
    label: str
    amount: int


@dataclass(frozen=True)
class Quote:
    item_id: str
    lines: tuple
    total: int


def build_quote(catalogue, item_id, start, days, extras=()):
    """A quote for one item. `start` is a date, amounts are in cents."""
    if days < 1:
        raise ValueError("a hire takes at least one day")
    item = catalogue.item(item_id)
    prices = extra_prices(item, days)
    chosen = list(item["included"])
    for extra in extras:
        if extra not in prices and all(extra != c["id"] for c in chosen):
            raise UnknownExtra(f"{item_id} has no extra {extra}")
        if all(extra != c["id"] for c in chosen):
            chosen.append({"id": extra, "price": prices[extra]})

    lines = [Line(f"{item['name']}, {days} days", days * per_day(tiers_for(item, start), days))]
    lines += [Line(c["id"], c["price"]) for c in chosen]
    return Quote(item_id, tuple(lines), sum(line.amount for line in lines))
