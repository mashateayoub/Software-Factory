"""heatgrid run <job> [--settings settings.json] [--jobs config/jobs.json]"""
import argparse
import json
from datetime import date
from pathlib import Path

from .jobs.runner import load_jobs, run_job


def main(argv=None):
    parser = argparse.ArgumentParser(prog="heatgrid")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run one job now")
    run.add_argument("job")
    run.add_argument("--settings", default="settings.json")
    run.add_argument("--jobs", default="config/jobs.json")
    args = parser.parse_args(argv)
    settings = {"today": date.today().isoformat(), **json.loads(Path(args.settings).read_text(encoding="utf-8"))}
    print(json.dumps(run_job(args.job, load_jobs(args.jobs), settings)))
