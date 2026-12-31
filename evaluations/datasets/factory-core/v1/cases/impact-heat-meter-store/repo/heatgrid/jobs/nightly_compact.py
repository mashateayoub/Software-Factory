"""Thin out readings that are older than a year."""
from datetime import date

from ..storage import SeriesStore


def run(settings):
    today = date.fromisoformat(settings["today"])
    before = today.replace(year=today.year - 1, day=min(today.day, 28)).isoformat()
    store = SeriesStore(settings["readings"])
    try:
        return {"removed": store.compact(before)}
    finally:
        store.close()
