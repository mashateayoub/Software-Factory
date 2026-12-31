"""Rules for readers."""
from ..core.dates import add_days
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class ReaderService:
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

    def register(self, name, email, today):
        card = queries.next_card(self.db, self.town)
        return self.create(card=card, name=name, email=email, valid_until=add_days(today, 365))
