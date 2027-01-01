# reorder

Says what a small shop has to order, and which goods expire. It reads one CSV file with the stock:
`item,supplier,on_hand,per_day,pack,expires`. `expires` may be empty.

```console
$ python3 -m reorder suggest samples/stock.csv --today 2026-03-02 --days 14
oat drink     norddairy   2 packs (24)
rice          millhouse   1 pack (10)
yoghurt       norddairy   3 packs (18)
$ python3 -m reorder expired samples/stock.csv --today 2026-03-02
yoghurt       expired 2026-03-01
oat drink     expires 2026-03-08
```

Orders are full packs. Goods that have expired do not count as stock. For options, defaults, variables and exit codes
see [the reference](docs/cli.md).

Run the tests with `python3 -m unittest`.
