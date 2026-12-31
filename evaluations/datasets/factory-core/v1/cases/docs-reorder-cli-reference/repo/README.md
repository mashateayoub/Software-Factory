# reorder

Says what a small shop has to order, and which goods expire. It reads one CSV file with the stock:
`item,supplier,on_hand,per_day,pack,expires`. `expires` may be empty.

```console
$ python3 -m reorder suggest samples/stock.csv --today 2026-03-02
oat drink     norddairy   2 packs (24)
rice          millhouse   1 pack (10)
```

It orders enough for 14 days and rounds up to full packs. Goods that have expired do not count as stock. The variable
`REORDER_DAYS` changes the number of days for all runs; it wins over `--days`.

```console
$ python3 -m reorder expired samples/stock.csv --today 2026-03-02
yoghurt       expired 2026-03-01
oat drink     expires 2026-03-08
```

The exit code is 1 when something went wrong, and 0 otherwise.

Run the tests with `python3 -m unittest`.
