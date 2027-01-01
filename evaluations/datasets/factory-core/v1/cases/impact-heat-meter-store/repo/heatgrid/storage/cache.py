"""The last known reading of each meter, for screens that refresh every few seconds."""
from __future__ import annotations

import time
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .timeseries import SeriesStore


class LastValues:
    def __init__(self, store: SeriesStore, seconds: float = 30, now=time.monotonic):
        self._store = store
        self._seconds = seconds
        self._now = now
        self._values: dict[str, tuple[float, tuple | None]] = {}

    def get(self, meter: str):
        read_at, value = self._values.get(meter, (float("-inf"), None))
        if self._now() - read_at > self._seconds:
            value = self._store.last(meter)
            self._values[meter] = (self._now(), value)
        return value
