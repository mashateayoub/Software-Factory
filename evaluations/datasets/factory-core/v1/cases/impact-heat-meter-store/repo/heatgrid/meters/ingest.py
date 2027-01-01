"""Read a file of telegrams into the store."""
from ..storage import EventLog, SeriesStore
from .decode import decode


def ingest_file(path, settings):
    """Bad lines are counted and logged; they never stop the import."""
    log = EventLog(settings["events"])
    good = bad = 0
    with SeriesStore(settings["readings"]) as store, open(path, encoding="ascii") as lines:
        for line in lines:
            try:
                telegram = decode(line)
            except ValueError as error:
                bad += 1
                log.append(settings["today"], "bad-telegram", error=str(error))
                continue
            store.append(telegram.meter, telegram.at, telegram.kwh)
            good += 1
    return good, bad
