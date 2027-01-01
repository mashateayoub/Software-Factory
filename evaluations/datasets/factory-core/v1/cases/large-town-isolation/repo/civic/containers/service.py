"""Rules for containers."""
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class ContainerService:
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

    def tour(self, today, limit_litres):
        """Fills one truck, the fullest containers first."""
        load, stops = 0, []
        for c in queries.to_empty(self.db, self.town, today):
            litres = c["litres"] * c["percent_full"] // 100
            if load + litres <= limit_litres:
                load += litres
                stops.append(c["id"])
        return stops
