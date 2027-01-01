"""Prices in tenths of a cent, so that a kWh price stays a whole number."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Tariff:
    per_kwh: int
    per_month: int


TARIFFS = {"home": Tariff(118, 14_900), "business": Tariff(104, 38_000), "public": Tariff(99, 21_500)}


def price_cents(tariff_name, kwh, months=1):
    tariff = TARIFFS[tariff_name]
    return round((tariff.per_kwh * kwh + tariff.per_month * months) / 10)
