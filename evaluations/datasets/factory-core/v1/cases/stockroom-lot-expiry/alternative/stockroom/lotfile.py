"""Lots as CSV, to move them between stores."""

import csv

from .model import Lot, StockError

COLUMNS = ["sku", "quantity", "received_on", "expires_on"]


def write_lots(path: str, lots: list[Lot]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(COLUMNS)
        for lot in lots:
            out.writerow([lot.sku, lot.quantity, lot.received_on, lot.expires_on])


def read_lots(path: str) -> list[dict]:
    try:
        with open(path, newline="", encoding="utf-8") as f:
            header, *rows = list(csv.reader(f)) or [[]]
            if header != COLUMNS and header != COLUMNS[:3]:
                raise StockError(f"{path}: the columns must be {','.join(COLUMNS)}")
            return [dict(zip(COLUMNS, row + [""] * (4 - len(row)))) for row in rows if row]
    except OSError as e:
        raise StockError(f"{path}: {e.strerror}") from None
