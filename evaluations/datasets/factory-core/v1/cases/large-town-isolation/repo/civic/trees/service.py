"""Rules for trees."""
from ..core.dates import add_days
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class TreeService:
    def __init__(self, db, session):
        self.db = db
        self.session = session
        self.town = session.town_id

    def create(self, **values):
        self.session.needs("clerk")
        unknown = set(values) - set(FIELDS)
        if unknown:
            raise Invalid(f"unknown fields: {', '.join(sorted(unknown))}")
        return queries.insert(self.db, self.town, values)

    def get(self, id):
        return queries.get(self.db, self.town, id)

    def list(self, status):
        return queries.with_status(self.db, self.town, status)

    def move(self, id, status):
        self.session.needs("clerk")
        check_step(STEPS, self.get(id)["status"], status)
        queries.set_status(self.db, self.town, id, status)
        return self.get(id)

    def needs_check(self, today):
        """Watched trees twice a year, all others every second year."""
        limits = {"watched": add_days(today, -182), "healthy": add_days(today, -730)}
        return [
            t
            for status, limit in limits.items()
            for t in self.list(status)
            if t["checked_on"] is None or t["checked_on"] < limit
        ]
