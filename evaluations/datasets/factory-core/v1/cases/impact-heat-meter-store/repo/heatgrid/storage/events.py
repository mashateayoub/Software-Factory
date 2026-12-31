"""What happened, one JSON object per line."""
import csv
import json
from pathlib import Path


class EventLog:
    def __init__(self, path):
        self._path = Path(path)

    def append(self, at, kind, **details):
        with self._path.open("a", encoding="utf-8") as f:
            f.write(json.dumps({"at": at, "kind": kind, **details}) + "\n")

    def read(self, kind=None):
        if not self._path.exists():
            return []
        events = [json.loads(line) for line in self._path.read_text(encoding="utf-8").splitlines()]
        return [e for e in events if kind in (None, e["kind"])]

    def first(self, kind):
        return next(iter(self.read(kind)), None)

    def export_csv(self, kind, out):
        writer = csv.writer(out)
        writer.writerow(["at", "details"])
        for event in self.read(kind):
            details = {k: v for k, v in event.items() if k not in ("at", "kind")}
            writer.writerow([event["at"], json.dumps(details)])
