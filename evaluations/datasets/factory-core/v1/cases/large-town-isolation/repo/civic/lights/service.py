"""Rules for lights."""
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class StreetLightService:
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

    def yearly_kwh(self):
        """The lights burn about 4,100 hours a year."""
        return round(queries.total_watts(self.db, self.town) * 4100 / 1000)

    def dark_streets(self):
        """Streets where three or more lights are broken get an electrician at once."""
        return sorted(s for s, n in queries.broken_by_street(self.db, self.town).items() if n >= 3)
