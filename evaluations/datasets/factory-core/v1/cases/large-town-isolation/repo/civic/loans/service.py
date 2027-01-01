"""Rules for loans."""
from ..core.dates import add_days
from ..readers import queries as readers
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class LoanService:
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

    def lend(self, card, title, today):
        reader = readers.by_card(self.db, self.town, card)
        if reader["status"] != "active" or reader["valid_until"] < today:
            raise Invalid("the card is not valid")
        if len(queries.of_card(self.db, self.town, card)) >= 8:
            raise Invalid("eight loans at a time are enough")
        return self.create(card=card, title=title, lent_on=today, due_on=add_days(today, 28))

    def reminders(self, today):
        return [f"{r['name']}: please return '{r['title']}'" for r in queries.overdue(self.db, self.town, today)]
