"""Invoices and reminders as plain text."""
from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .invoices import Invoice


def money(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d} EUR"


def invoice_text(invoice: Invoice) -> str:
    return f"Invoice {invoice.number}\n{invoice.house}\n{invoice.kwh} kWh in {invoice.month}: {money(invoice.cents)}\n"


def reminder_text(number: str, cents: int, days: int) -> str:
    return f"Invoice {number} over {money(cents)} has been open for {days} days.\n"
