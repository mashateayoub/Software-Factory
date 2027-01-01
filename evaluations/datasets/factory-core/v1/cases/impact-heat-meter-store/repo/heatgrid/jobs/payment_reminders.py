"""Remind houses of invoices that are still open after 21 days."""
import json
from datetime import date
from pathlib import Path

from ..billing.render import reminder_text


def run(settings):
    today, sent = date.fromisoformat(settings["today"]), 0
    for bill in json.loads(Path(settings["open_invoices"]).read_text(encoding="utf-8")):
        days = (today - date.fromisoformat(bill["sent"])).days
        if days > 21:
            text = reminder_text(bill["number"], bill["cents"], days)
            Path(settings["outbox"], f"reminder-{bill['number']}.txt").write_text(text, encoding="utf-8")
            sent += 1
    return {"sent": sent}
