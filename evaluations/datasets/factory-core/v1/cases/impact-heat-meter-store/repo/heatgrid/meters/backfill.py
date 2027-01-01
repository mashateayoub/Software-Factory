"""Add readings by hand, after a meter was silent for a while."""
import sys

import heatgrid.storage.timeseries as ts


def backfill(path, rows):
    """Straight line between two known readings; `rows` are (meter, times, first kWh, last kWh)."""
    with ts.SeriesStore(path) as readings:
        for meter, times, low, high in rows:
            step = (high - low) / max(1, len(times) - 1)
            for i, at in enumerate(times):
                readings.append(meter, at, round(low + i * step, 1))


def main():
    path, meter, low, high, *times = sys.argv[1:]
    backfill(path, [(meter, times, float(low), float(high))])
