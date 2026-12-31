# The command line of reorder

```
python3 -m reorder suggest FILE [options]
python3 -m reorder expired FILE [options]
```

An option wins over its environment variable, and the variable over the default. An empty variable does not count.

## suggest

Prints what to order, by item. Goods that have expired do not count as stock.

| Option        | Default | Environment      | Meaning                                                            |
| ------------- | ------- | ---------------- | ------------------------------------------------------------------ |
| `--days`      | `21`    | `REORDER_DAYS`   | How many days the stock has to last.                               |
| `--supplier`  | -       | -                | Only goods of this supplier. The name has to be exactly the same.  |
| `--min-packs` | `1`     | -                | Leave out orders of fewer packs. `0` also shows goods with enough stock. |
| `--format`    | `text`  | `REORDER_FORMAT` | `text` or `csv`. CSV has a line with the names of the columns.     |
| `--today`     | `today` | -                | Work with another date, written as `2026-03-02`.                   |

```console
$ python3 -m reorder suggest samples/stock.csv --today 2026-03-02 --days 14 --supplier millhouse
rice          millhouse   1 pack (10)
$ REORDER_DAYS=30 python3 -m reorder suggest samples/stock.csv --today 2026-03-02 --min-packs 5 --format csv
item,supplier,packs,pieces
oat drink,norddairy,6,72
yoghurt,norddairy,5,30
```

## expired

Prints the goods in stock that have expired or expire soon, the oldest first.

| Option     | Default | Environment      | Meaning                                                              |
| ---------- | ------- | ---------------- | -------------------------------------------------------------------- |
| `--within` | `7`     | `REORDER_WITHIN` | Also show goods that expire in this number of days.                  |
| `--fail`   | `off`   | -                | End with exit code 1 when goods have expired.                        |
| `--format` | `text`  | `REORDER_FORMAT` | `text` or `csv`. CSV has a line with the names of the columns.       |
| `--today`  | `today` | -                | Work with another date, written as `2026-03-02`.                     |

```console
$ python3 -m reorder expired samples/stock.csv --today 2026-03-02 --within 0 --fail
yoghurt       expired 2026-03-01
(exit code 1)
```

## Exit codes

| Code | Meaning                                                        |
| ---- | -------------------------------------------------------------- |
| 0    | The report was printed, also when it is empty.                 |
| 1    | Only for `expired --fail`: at least one good has expired.      |
| 2    | An option, argument or environment variable is wrong.          |
| 3    | The stock file cannot be read.                                 |
| 4    | A line of the stock file is wrong; the message has its number. |

```console
$ python3 -m reorder suggest samples/stock.csv --days soon
reorder: argument --days: invalid int value: 'soon'
(exit code 2)
$ python3 -m reorder suggest samples/missing.csv
reorder: cannot read samples/missing.csv
(exit code 3)
$ python3 -m reorder expired samples/broken.csv
reorder: samples/broken.csv: line 3 is wrong
(exit code 4)
```
