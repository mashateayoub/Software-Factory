"""What went into a branch and what came out at the houses."""
from ..storage.timeseries import SeriesStore


def used(store: SeriesStore, meter, start, end):
    readings = store.read(meter, start, end)
    return readings[-1][1] - readings[0][1] if len(readings) > 1 else 0.0


def branch_loss(store: SeriesStore, catalog, branch_meter, start, end):
    """Share of the heat that did not arrive, 0.08 for 8 %; None without any input."""
    delivered = used(store, branch_meter.id, start, end)
    if not delivered:
        return None
    arrived = sum(used(store, m.id, start, end) for m in catalog.on_branch(branch_meter.branch))
    return round(1 - arrived / delivered, 4)
