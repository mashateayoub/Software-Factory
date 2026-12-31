"""Load a job by the name of its module and run it."""
import importlib
import json
from pathlib import Path

from ..storage.events import EventLog


def load_jobs(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def run_job(name, jobs, settings):
    if name not in jobs:
        raise KeyError(f"no such job: {name}")
    module = importlib.import_module(jobs[name]["module"])
    result = module.run(settings)
    EventLog(settings["events"]).append(settings["today"], "job", name=name, result=result)
    return result
