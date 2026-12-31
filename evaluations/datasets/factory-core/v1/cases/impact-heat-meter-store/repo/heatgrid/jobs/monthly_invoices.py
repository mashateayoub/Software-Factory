"""Write the invoices of last month."""
from datetime import date, timedelta
from pathlib import Path

from ..billing.invoices import make_invoice
from ..billing.render import invoice_text
from ..meters.catalog import Catalog


def run(settings):
    month = (date.fromisoformat(settings["today"]).replace(day=1) - timedelta(days=1)).isoformat()[:7]
    catalog, silent = Catalog.load(settings["catalog"]), []
    houses = [m for b in catalog.branch_meters() for m in catalog.on_branch(b.branch)]
    for meter in houses:
        invoice = make_invoice(settings, meter, month)
        if invoice is None:
            silent.append(meter.id)
            continue
        Path(settings["outbox"], f"{invoice.number}.txt").write_text(invoice_text(invoice), encoding="utf-8")
    return {"written": len(houses) - len(silent), "silent": silent}
