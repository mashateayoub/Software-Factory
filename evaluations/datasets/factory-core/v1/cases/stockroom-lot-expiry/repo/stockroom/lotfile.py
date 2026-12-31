"""Lots as CSV, to move them between stores."""

import csv

from .model import Lot, StockError

COLUMNS = ["sku", "quantity", "received_on"]


def write_lots(path: str, lots: list[Lot]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(COLUMNS)
        for lot in lots:
            out.writerow([lot.sku, lot.quantity, lot.received_on])


def read_lots(path: str) -> list[dict]:
    try:
        with open(path, newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames != COLUMNS:
                raise StockError(f"{path}: the columns must be {','.join(COLUMNS)}")
            return list(reader)
    except OSError as e:
        raise StockError(f"{path}: {e.strerror}") from None
