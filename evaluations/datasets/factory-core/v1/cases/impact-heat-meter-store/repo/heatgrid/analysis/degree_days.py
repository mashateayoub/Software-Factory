"""How much heating a day needs, from its mean outside temperature."""
import json
from pathlib import Path

LIMIT = 15.0
INDOOR = 20.0


def degree_days(temperatures):
    return sum(INDOOR - t for t in temperatures if t < LIMIT)


def load_temperatures(path):
    """{"2026-01-31": -2.4, ...}"""
    file = Path(path)
    return json.loads(file.read_text(encoding="utf-8")) if file.exists() else {}
