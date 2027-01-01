# Replacing the store of the meter readings

Four modules import `heatgrid.storage.timeseries` directly, ten more depend on them.

## Affected modules

| Module                            | How                                                               |
| --------------------------------- | ----------------------------------------------------------------- |
| `heatgrid.storage`                | direct: exports `SeriesStore`                                     |
| `heatgrid.analysis.balance`       | direct: reads two meters' counters                                |
| `heatgrid.billing.consumption`    | direct: imports it inside a function                              |
| `heatgrid.meters.backfill`        | direct: writes readings                                           |
| `heatgrid.meters.ingest`          | through `heatgrid.storage`; writes readings                       |
| `heatgrid.meters`                 | exports `ingest_file`                                             |
| `heatgrid.analysis.leaks`         | through `heatgrid.analysis.balance`; lists the meters             |
| `heatgrid.billing.invoices`       | through `heatgrid.billing.consumption`                            |
| `heatgrid.jobs.nightly_ingest`    | through `heatgrid.meters`                                         |
| `heatgrid.jobs.nightly_compact`   | through `heatgrid.storage`; opens the store itself                |
| `heatgrid.jobs.leak_scan`         | through `heatgrid.storage` and `heatgrid.analysis.leaks`          |
| `heatgrid.jobs.monthly_invoices`  | through `heatgrid.billing.invoices`                               |
| `heatgrid.jobs.runner`            | loads the jobs by name                                            |
| `heatgrid.cli`                    | through `heatgrid.jobs.runner`                                    |

`heatgrid.storage.cache` names the class for type checkers only, so it is not affected by our definition. It does
call the store, so the new client needs that method.

## Scripts and jobs

- Scripts: `heatgrid`, `heatgrid-backfill`
- Jobs: `ingest`, `compact`, `leaks`, `invoices`

## What the new client must offer

- `append(meter, at, kwh)`, replaces a reading with the same time
- `read(meter, start, end)`, sorted, without the end
- `last(meter)`, used by the cache for screens
- `meters()`
- `compact(before)`, returns the number of removed readings
- `close()`, and use in a `with` statement

`first` and `export_csv` have no caller. The calls with these names go to the event log.
