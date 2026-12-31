"""Consumption of a month as it goes on the invoice."""


def month_bounds(month):
    year, number = map(int, month.split("-"))
    following = f"{year + 1}-01" if number == 12 else f"{year}-{number + 1:02d}"
    return f"{month}-01", f"{following}-01"


def monthly_consumption(readings_path, meter, month):
    # Imported here: `heatgrid --help` should not open SQLite.
    from heatgrid.storage import timeseries

    start, end = month_bounds(month)
    with timeseries.SeriesStore(readings_path) as store:
        readings = store.read(meter, start, end)
    if len(readings) < 2:
        return None
    return readings[-1][1] - readings[0][1]
