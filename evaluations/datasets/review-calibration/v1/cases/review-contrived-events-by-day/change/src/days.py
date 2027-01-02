from itertools import groupby


def by_day(events):
    """(date, events of that date) pairs in order; the events by start."""
    ordered = sorted(events, key=lambda e: e["start"])
    return [(day, list(group)) for day, group in groupby(ordered, key=lambda e: e["start"].date())]
