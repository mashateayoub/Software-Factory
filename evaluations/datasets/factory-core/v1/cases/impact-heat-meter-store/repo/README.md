# heatgrid

Meter readings, bills and alerts for a district heating network with a few thousand houses.

    python3 -m unittest discover -s tests     run the tests
    heatgrid run <job>                        run one job of config/jobs.json now

Readings are kept in `heatgrid/storage/timeseries.py`, a SQLite file. Everything that happened (imports, alerts,
job runs) goes to an event log next to it. Jobs are ordinary modules with a `run(settings)` function; the runner
loads them by the names in `config/jobs.json`.

How we look at dependencies between modules is described in [docs/dependencies.md](docs/dependencies.md).
