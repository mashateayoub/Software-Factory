from .model import Lot, Movement, StockError, parse_day, parse_quantity
from .storage import Storage


class Stockroom:
    def __init__(self, storage: Storage):
        self.storage = storage

    def receive(self, sku: str, quantity, on: str, expires: str | None = None) -> Lot:
        with self.storage:
            return self._receive(sku, quantity, on, expires)

    def _receive(self, sku: str, quantity, on: str, expires: str | None) -> Lot:
        if not sku:
            raise StockError("an article number is needed")
        parse_day(on)
        if expires is not None and parse_day(expires) < on:
            raise StockError(f"a lot that arrives on {on} cannot have expired on {expires}")
        lot_id = self.storage.add_lot(sku, parse_quantity(quantity), on, expires)
        return self.storage.lot(lot_id)

    def import_lots(self, rows: list[dict]) -> int:
        """Add all rows, or none of them."""
        with self.storage:
            for row in rows:
                self._receive(row["sku"], row["quantity"], row["received_on"], row.get("expires_on") or None)
        return len(rows)

    def lots(self, sku: str | None = None) -> list[Lot]:
        return self.storage.lots(sku)

    def _usable(self, sku: str, on: str) -> list[Lot]:
        parse_day(on)
        return [lot for lot in self.storage.lots(sku) if lot.usable_on(on)]

    def on_hand(self, sku: str, on: str) -> int:
        return sum(lot.quantity for lot in self._usable(sku, on))

    def issue(self, sku: str, quantity, on: str) -> list[Movement]:
        """Take stock from the lots that expire first, then from the oldest; returns what was taken from which lot."""
        wanted = parse_quantity(quantity)
        # The sort is stable, so equal lots stay in the order of arrival.
        lots = sorted(self._usable(sku, on), key=lambda lot: (lot.expires_on is None, lot.expires_on or ""))
        available = sum(lot.quantity for lot in lots)
        if available < wanted:
            raise StockError(f"not enough {sku}: {available} left, {wanted} wanted")
        taken = []
        with self.storage:
            for lot in lots:
                if not wanted:
                    break
                part = min(wanted, lot.quantity)
                self.storage.set_quantity(lot.id, lot.quantity - part)
                self.storage.add_movement(lot.id, part, on)
                taken.append(Movement(lot.id, part, on))
                wanted -= part
        return taken

    def split(self, lot_id: int, quantity) -> Lot:
        """Move a part of a lot into a new lot."""
        part = parse_quantity(quantity)
        lot = self.storage.lot(lot_id)
        if lot is None:
            raise StockError(f"there is no lot {lot_id}")
        if part >= lot.quantity:
            raise StockError(f"lot {lot_id} has {lot.quantity}, so {part} cannot be split off")
        with self.storage:
            self.storage.set_quantity(lot.id, lot.quantity - part)
            new_id = self.storage.add_lot(lot.sku, part, lot.received_on, lot.expires_on)
        return self.storage.lot(new_id)

    def history(self, sku: str) -> list[Movement]:
        return self.storage.movements(sku)
