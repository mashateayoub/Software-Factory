"""python3 -m civic.cli <database> <town> <module> <status>"""
import importlib
import sys

from .core.db import connect
from .core.errors import NotFound
from .registry import MODELS


def main(argv, out=print):
    path, town_name, module, status = argv
    if module not in {m.NAME for m in MODELS}:
        raise NotFound("module", module)
    db = connect(path)
    town = db.execute("select id from towns where name = ?", (town_name,)).fetchone()
    if town is None:
        raise NotFound("town", town_name)
    queries = importlib.import_module(f"civic.{module}.queries")
    views = importlib.import_module(f"civic.{module}.views")
    out(views.as_table(queries.with_status(db, town["id"], status)))


if __name__ == "__main__":
    main(sys.argv[1:])
