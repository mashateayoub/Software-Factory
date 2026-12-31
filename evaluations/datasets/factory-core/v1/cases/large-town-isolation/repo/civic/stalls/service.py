"""Rules for stalls."""
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class StallService:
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

    def rent(self, trader, metres, paid_until, power=False):
        """The smallest free place that is long enough."""
        fitting = [s for s in self.list("free") if s["metres"] >= metres and (s["power"] or not power)]
        if not fitting:
            raise Invalid("there is no free place of this size")
        best = min(fitting, key=lambda s: (s["metres"], s["id"]))
        queries.assign(self.db, self.town, best["id"], trader, paid_until)
        return self.get(best["id"])
