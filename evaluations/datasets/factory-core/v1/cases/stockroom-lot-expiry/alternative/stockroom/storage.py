import sqlite3

from .model import Lot, Movement

SCHEMA = """
create table if not exists lots (
  id integer primary key,
  sku text not null,
  quantity integer not null check (quantity >= 0),
  received_on text not null
);
create table if not exists expiry_dates (
  lot_id integer primary key references lots (id),
  expires_on text not null
);
create table if not exists movements (
  id integer primary key,
  lot_id integer not null references lots (id),
  quantity integer not null,
  moved_on text not null
);
"""


class Storage:
    """Reads and writes rows. `with storage:` makes everything inside it happen completely or not at all."""

    def __init__(self, path: str):
        self.db = sqlite3.connect(path)
        self.db.executescript(SCHEMA)

    def close(self):
        self.db.close()

    def __enter__(self):
        return self.db.__enter__()

    def __exit__(self, *exc):
        return self.db.__exit__(*exc)

    def add_lot(self, sku: str, quantity: int, received_on: str, expires_on: str | None) -> int:
        cursor = self.db.execute(
            "insert into lots (sku, quantity, received_on) values (?, ?, ?)",
            (sku, quantity, received_on),
        )
        if expires_on:
            self.db.execute("insert into expiry_dates values (?, ?)", (cursor.lastrowid, expires_on))
        return cursor.lastrowid

    def lot(self, lot_id: int) -> Lot | None:
        row = self.db.execute(
            "select id, sku, quantity, received_on, expires_on from lots left join expiry_dates on lot_id = id where id = ?", (lot_id,)
        ).fetchone()
        return Lot(*row) if row else None

    def lots(self, sku: str | None = None) -> list[Lot]:
        """Lots with something left, the ones that arrived first at the top."""
        rows = self.db.execute(
            """select id, sku, quantity, received_on, expires_on from lots left join expiry_dates on lot_id = id
               where quantity > 0 and (? is null or sku = ?)
               order by received_on, id""",
            (sku, sku),
        )
        return [Lot(*row) for row in rows]

    def usable_lots(self, sku: str, on: str) -> list[Lot]:
        """Lots that can be used on a day, in the order in which they should be used."""
        rows = self.db.execute(
            """select id, sku, quantity, received_on, expires_on from lots left join expiry_dates on lot_id = id
               where quantity > 0 and sku = ? and coalesce(expires_on, '9999-12-31') >= ?
               order by expires_on is null, expires_on, received_on, id""",
            (sku, on),
        )
        return [Lot(*row) for row in rows]

    def set_quantity(self, lot_id: int, quantity: int) -> None:
        self.db.execute("update lots set quantity = ? where id = ?", (quantity, lot_id))

    def add_movement(self, lot_id: int, quantity: int, on: str) -> None:
        self.db.execute(
            "insert into movements (lot_id, quantity, moved_on) values (?, ?, ?)", (lot_id, quantity, on)
        )

    def movements(self, sku: str) -> list[Movement]:
        rows = self.db.execute(
            """select m.lot_id, m.quantity, m.moved_on from movements m join lots l on l.id = m.lot_id
               where l.sku = ? order by m.id""",
            (sku,),
        )
        return [Movement(*row) for row in rows]
