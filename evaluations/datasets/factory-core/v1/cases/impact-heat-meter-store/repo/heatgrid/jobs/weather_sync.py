"""Keep the outside temperatures of the last days, and a table of the imports for the control room."""
import json
from pathlib import Path

from ..analysis.degree_days import degree_days, load_temperatures
from ..storage.events import EventLog


def run(settings):
    known = load_temperatures(settings["weather"])
    known.update(load_temperatures(settings["weather_new"]))
    Path(settings["weather"]).write_text(json.dumps(known, sort_keys=True), encoding="utf-8")
    log = EventLog(settings["events"])
    if log.first("bad-telegram"):
        with open(settings["events"] + ".csv", "w", encoding="utf-8", newline="") as out:
            log.export_csv("bad-telegram", out)
    return {"degree_days": round(degree_days(known.values()), 1)}
