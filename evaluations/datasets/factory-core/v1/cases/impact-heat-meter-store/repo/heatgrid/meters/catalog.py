"""Which meter hangs where."""
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Meter:
    id: str
    branch: str
    house: str
    tariff: str = "home"
    is_branch_meter: bool = False


class Catalog:
    def __init__(self, meters):
        self._meters = {m.id: m for m in meters}

    @classmethod
    def load(cls, path):
        return cls(Meter(**m) for m in json.loads(Path(path).read_text(encoding="utf-8")))

    def get(self, meter_id):
        return self._meters.get(meter_id)

    def on_branch(self, branch):
        return [m for m in self._meters.values() if m.branch == branch and not m.is_branch_meter]

    def branch_meters(self):
        return [m for m in self._meters.values() if m.is_branch_meter]
