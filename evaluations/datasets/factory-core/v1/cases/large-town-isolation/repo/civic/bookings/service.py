"""Rules for bookings."""
from ..halls import queries as halls
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class BookingService:
    def __init__(self, db, session):
        self.db = db
        self.session = session
        self.town = session.town_id

    def create(self, **values):
        self.session.needs("clerk")
        unknown = set(values) - set(FIELDS)
        if unknown:
            raise Invalid(f"unknown fields: {', '.join(sorted(unknown))}")
        halls.get(self.db, self.town, values["hall_id"])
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

    def confirm(self, id):
        booking = self.get(id)
        others = queries.clashes(
            self.db, self.town, booking["hall_id"], booking["day"], booking["from_hour"], booking["to_hour"]
        )
        if others:
            raise Invalid(f"the hall is taken by booking {others[0]['id']}")
        return self.move(id, "confirmed")
