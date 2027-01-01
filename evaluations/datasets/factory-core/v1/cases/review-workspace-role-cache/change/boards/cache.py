import time


class TimedCache:
    """Keeps values for a limited time, and at most `max_entries` of them: the oldest are dropped first."""

    def __init__(self, seconds, max_entries, clock=time.monotonic):
        self._seconds = seconds
        self._max_entries = max_entries
        self._clock = clock
        self._entries = {}

    def get(self, key, load):
        """The value for a key; `load` gives it when it is not here or too old."""
        entry = self._entries.get(key)
        if entry is not None and self._clock() < entry[1]:
            return entry[0]
        expires = self._clock() + self._seconds
        value = load()
        self._entries.pop(key, None)
        while len(self._entries) >= self._max_entries:
            del self._entries[next(iter(self._entries))]
        self._entries[key] = (value, expires)
        return value

    def forget(self, key):
        self._entries.pop(key, None)

    def __len__(self):
        return len(self._entries)
