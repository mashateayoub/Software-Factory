"""What the visits of a month cost. Nothing here reads, writes or prints."""

import re
from collections.abc import Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Boat:
    name: str
    nights: int
    cents: int


@dataclass(frozen=True)
class Bill:
    month: str
    boats: tuple[Boat, ...]
    nights: int
    net_cents: int
    vat_cents: int
    skipped: tuple[int, ...]


def check_month(month: str) -> None:
    ok = len(month) == 7 and month[4] == "-" and (month[:4] + month[5:]).isdigit() and 1 <= int(month[5:]) <= 12
    if not ok:
        raise ValueError(f"bad month: {month}")


def _fee(length: int, nights: int, flags: str) -> int:
    metres = (length + 9) // 10
    cents = metres * 180 * (nights - nights // 7)
    if "E" in flags:
        cents += 350 * nights
    if "M" in flags:
        # Truncated from a float, as the bills always were.
        cents = int(cents * 0.85)
    return cents


def bill_month(lines: Iterable[str], month: str) -> Bill:
    check_month(month)
    boats: dict[str, Boat] = {}
    skipped = []
    for number, line in enumerate(lines, 1):
        if not line.strip() or line.startswith("#"):
            continue
        fields = line.strip().split(";")
        try:
            name, day, length, nights = fields[0].strip(), fields[1], int(fields[2]), int(fields[3])
        except (IndexError, ValueError):
            skipped.append(number)
            continue
        if day[:7] != month:
            continue
        if length <= 0 or nights <= 0:
            skipped.append(number)
            continue
        old = boats.get(name.upper(), Boat(name, 0, 0))
        fee = _fee(length, nights, fields[4] if len(fields) > 4 else "")
        boats[name.upper()] = Boat(old.name, old.nights + nights, old.cents + fee)
    listed = tuple(sorted(boats.values(), key=lambda b: -b.cents))
    net = sum(b.cents for b in listed)
    return Bill(month, listed, sum(b.nights for b in listed), net, int(net * 0.07 + 0.5), tuple(skipped))
