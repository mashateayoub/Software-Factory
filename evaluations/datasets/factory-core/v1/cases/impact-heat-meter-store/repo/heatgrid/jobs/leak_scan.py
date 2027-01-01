"""Weekly look at the losses of every branch."""
from datetime import date, timedelta

from ..alerts.notify import notify
from ..analysis.leaks import suspicious_branches
from ..meters.catalog import Catalog


def run(settings):
    from ..storage import SeriesStore

    end = date.fromisoformat(settings["today"])
    start = end - timedelta(days=7)
    with SeriesStore(settings["readings"]) as store:
        found = suspicious_branches(store, Catalog.load(settings["catalog"]), start.isoformat(), end.isoformat())
    for branch, loss in found:
        notify(settings, branch, f"loses {loss:.0%} of its heat")
    return {"branches": [branch for branch, _ in found]}
