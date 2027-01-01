"""Read the telegram files that the radio gateway left in the inbox."""
from pathlib import Path

from ..meters import ingest_file


def run(settings):
    good = bad = 0
    for path in sorted(Path(settings["inbox"]).glob("*.txt")):
        g, b = ingest_file(path, settings)
        good, bad = good + g, bad + b
        path.rename(path.with_suffix(".done"))
    return {"good": good, "bad": bad}
