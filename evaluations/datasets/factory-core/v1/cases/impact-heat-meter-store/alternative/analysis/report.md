# Impact

## Scripts and jobs

People and timers notice the change in heatgrid, heatgrid-backfill and in the jobs ingest, compact, leaks and invoices.

## What the new client must offer

append, read, last, meters, compact and close. All other methods can go.

## Affected modules

### Import the store themselves
heatgrid.storage, heatgrid.meters.backfill, heatgrid.billing.consumption and heatgrid.analysis.balance.

### Readings come in
heatgrid.meters.ingest -> heatgrid.meters -> heatgrid.jobs.nightly_ingest

### Readings are used
heatgrid.billing.invoices -> heatgrid.jobs.monthly_invoices, heatgrid.analysis.leaks -> heatgrid.jobs.leak_scan,
and heatgrid.jobs.nightly_compact.

### Start of everything
heatgrid.jobs.runner -> heatgrid.cli
