# tool-hire

Prices for a shop that hires out tools. Amounts are whole cents. Times are local shop times written as
`2026-03-02T09:00`, without a zone.

## Rules

- **Days.** A rental is charged by periods of 24 hours, counted from the pickup. A period that has started counts
  as a day. A customer who is at most 60 minutes over does not pay for another day. Every rental costs at least one day.
- **Weeks.** A full week costs five day rates, and no part of a week costs more than that.
- **Late returns.** After the agreed time, every started period of 24 hours costs one and a half day rates.
  There are no free minutes here: the customer has had the reminder.
- **Calendar.** The planning board counts calendar days, not periods of 24 hours: a tool that is out from
  Monday evening to Tuesday morning blocks two days.

## Modules

| Module            | What it does                                                  |
| ----------------- | ------------------------------------------------------------- |
| `src/quote.js`    | price before the rental, for the times the customer asks for  |
| `src/invoice.js`  | price after the rental, for the real times, minus the deposit |
| `src/overdue.js`  | fee and text for a rental that is late                        |
| `src/calendar.js` | days a rental blocks on the planning board                    |

Run the tests with `npm test`.
