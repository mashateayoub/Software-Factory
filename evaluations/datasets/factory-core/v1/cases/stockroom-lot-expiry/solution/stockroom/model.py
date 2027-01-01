from dataclasses import dataclass
from datetime import date


class StockError(Exception):
    """Something the user asked for that cannot be done."""


def parse_day(text: str) -> str:
    """A day as YYYY-MM-DD. Other spellings that Python knows, such as 20260302, are refused."""
    try:
        day = date.fromisoformat(text)
    except (TypeError, ValueError):
        raise StockError(f"not a day: {text}") from None
    if day.isoformat() != text:
        raise StockError(f"not a day: {text}")
    return text


def parse_quantity(value) -> int:
    try:
        quantity = int(value)
    except (TypeError, ValueError):
        raise StockError(f"not a quantity: {value}") from None
    if quantity < 1:
        raise StockError(f"not a quantity: {value}")
    return quantity


@dataclass(frozen=True)
class Lot:
    id: int
    sku: str
    quantity: int
    received_on: str
    expires_on: str | None = None

    def usable_on(self, day: str) -> bool:
        """The expiry date itself is the last day a lot can be used."""
        return self.expires_on is None or day <= self.expires_on


@dataclass(frozen=True)
class Movement:
    lot_id: int
    quantity: int
    on: str
