# harbour-fees

The night fees of the guest jetty. Python 3.11, no packages.

```
python3 bill.py visits.txt 2026-07
```

`visits.txt` has one visit on each line: `boat;arrival day;length in decimetres;nights;flags`, for example
`Seeschwalbe;2026-07-04;94;3;EM` (E: used electricity, M: club member). Empty lines and lines starting with `#` are
ignored.

A cron job mails what the script prints, and the bookkeeping program reads `ledger.csv`, to which every run with visits
adds one line in the current folder.

Tests: `python3 -m unittest`
