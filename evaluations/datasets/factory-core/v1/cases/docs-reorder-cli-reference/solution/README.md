# reorder

Says what a small shop has to order, and which goods expire. It reads one CSV file with the stock:
`item,supplier,on_hand,per_day,pack,expires`. `expires` may be empty.

```console
$ python3 -m reorder suggest samples/stock.csv --today 2026-03-02
oat drink     norddairy   4 packs (48)
rice          millhouse   3 packs (30)
yoghurt       norddairy   4 packs (24)
```

It orders enough for 21 days and rounds up to full packs. Goods that have expired do not count as stock. The variable
`REORDER_DAYS` changes the number of days for all runs; `--days` wins over it.

```console
$ python3 -m reorder expired samples/stock.csv --today 2026-03-02
yoghurt       expired 2026-03-01
oat drink     expires 2026-03-08
```

An exit code of 2 or more means that something went wrong. All options and exit codes are in
[docs/cli.md](docs/cli.md).

Run the tests with `python3 -m unittest`.
