"""Look at the last readings of all meters and report the silent ones."""
import json
import sys

from ..meters.catalog import Catalog
from ..storage.cache import LastValues
from .notify import notify
from .rules import silent


def watch(store, catalog_path, meters, settings):
    catalog, values = Catalog.load(catalog_path), LastValues(store)
    messages = 0
    for meter in meters:
        reading = values.get(meter)
        if catalog.get(meter) and silent(reading and reading[0], settings["today"]):
            messages += notify(settings, meter, "no reading for more than two days")
    return messages


class _Snapshot:
    """The control room gets a JSON file with the last readings, not the store itself."""

    def __init__(self, path):
        with open(path, encoding="utf-8") as f:
            self.values = json.load(f)

    def last(self, meter):
        return self.values.get(meter)


def main():
    snapshot_path, catalog_path, events, today = sys.argv[1:]
    snapshot = _Snapshot(snapshot_path)
    print(watch(snapshot, catalog_path, list(snapshot.values), {"events": events, "today": today}))
