"""One invoice for each house and month."""
from dataclasses import dataclass

from .consumption import monthly_consumption
from .tariffs import price_cents


@dataclass(frozen=True)
class Invoice:
    number: str
    house: str
    month: str
    kwh: float
    cents: int


def make_invoice(settings, meter, month):
    """None when the meter was silent; somebody then reads it by hand."""
    kwh = monthly_consumption(settings["readings"], meter.id, month)
    if kwh is None:
        return None
    return Invoice(f"{month}-{meter.id}", meter.house, month, round(kwh, 1), price_cents(meter.tariff, kwh))
