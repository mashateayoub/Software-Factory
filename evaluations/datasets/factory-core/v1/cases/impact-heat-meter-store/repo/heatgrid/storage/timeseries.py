"""Meter readings in one SQLite file."""
import csv
import sqlite3

SCHEMA = """
create table if not exists reading (
  meter text not null, at text not null, kwh real not null, primary key (meter, at)
) without rowid
"""


class SeriesStore:
    """Readings are cumulative: the counter of the meter, in kWh."""

    def __init__(self, path):
        self._db = sqlite3.connect(path)
        self._db.execute(SCHEMA)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def append(self, meter, at, kwh):
        with self._db:
            self._db.execute("insert or replace into reading values (?, ?, ?)", (meter, at, kwh))

    def read(self, meter, start, end):
        rows = self._db.execute(
            "select at, kwh from reading where meter = ? and at >= ? and at < ? order by at", (meter, start, end)
        )
        return rows.fetchall()

    def first(self, meter):
        return self._db.execute("select at, kwh from reading where meter = ? order by at limit 1", (meter,)).fetchone()

    def last(self, meter):
        return self._db.execute(
            "select at, kwh from reading where meter = ? order by at desc limit 1", (meter,)
        ).fetchone()

    def meters(self):
        return [m for (m,) in self._db.execute("select distinct meter from reading order by meter")]

    def compact(self, before):
        """Keep one reading a day for everything older than `before`."""
        with self._db:
            cursor = self._db.execute(
                "delete from reading where at < ? and exists (select 1 from reading r where r.meter = reading.meter"
                " and substr(r.at, 1, 10) = substr(reading.at, 1, 10) and r.at > reading.at)",
                (before,),
            )
        return cursor.rowcount

    def export_csv(self, meter, out):
        writer = csv.writer(out)
        writer.writerow(["at", "kwh"])
        writer.writerows(self._db.execute("select at, kwh from reading where meter = ? order by at", (meter,)))

    def close(self):
        self._db.close()
