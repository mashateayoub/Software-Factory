# reorder: reference

## Exit codes

|Code|Meaning|
|--|--|
|4|bad line in the stock file|
|3|no such file, or not readable|
|2|wrong call or wrong variable|
|1|expired goods found (`--fail`)|
|0|everything else|

```console
$ REORDER_FORMAT=xml python3 -m reorder expired samples/stock.csv
reorder: REORDER_FORMAT: not usable: xml
(exit code 2)
```

```console
$ python3 -m reorder expired nothing.csv
reorder: cannot read nothing.csv
(exit code 3)
```

```console
$ python3 -m reorder suggest samples/broken.csv
reorder: samples/broken.csv: line 3 is wrong
(exit code 4)
```

## `expired`

|Option|Default|Environment|Meaning|
|--|--|--|--|
|`--today`|`today`|-|date of the report|
|`--format`|`text`|`REORDER_FORMAT`|`text` or `csv`|
|`--fail`|`off`|-|exit code 1 when something has expired|
|`--within`|`7`|`REORDER_WITHIN`|days to look ahead|

```console
$ REORDER_WITHIN=1 python3 -m reorder expired --fail --format csv --today 2026-03-07 samples/stock.csv
item,expires,state
yoghurt,2026-03-01,expired
oat drink,2026-03-08,expires
(exit code 1)
```

## `suggest`

|Option|Default|Environment|Meaning|
|--|--|--|--|
|`--today`|`today`|-|date used to leave out expired stock|
|`--format`|`text`|`REORDER_FORMAT`|`text` or `csv`|
|`--supplier`|-|-|goods of one supplier only|
|`--min-packs`|`1`|-|smallest order that is shown|
|`--days`|`21`|`REORDER_DAYS`|days to buy for|

```console
$ python3 -m reorder suggest samples/stock.csv --supplier nobody --today 2026-01-01
```
