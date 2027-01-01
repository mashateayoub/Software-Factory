"""Branches that lose more heat than pipes of their age should."""
from . import balance

USUAL_LOSS = 0.12


def suspicious_branches(store, catalog, start, end):
    known = set(store.meters())
    found = []
    for meter in catalog.branch_meters():
        if meter.id not in known:
            continue
        loss = balance.branch_loss(store, catalog, meter, start, end)
        if loss is not None and loss > USUAL_LOSS:
            found.append((meter.branch, loss))
    return sorted(found, key=lambda item: -item[1])
