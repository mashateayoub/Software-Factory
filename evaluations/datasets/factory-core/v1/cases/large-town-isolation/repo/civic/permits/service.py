"""Rules for permits."""
from ..core.dates import add_working_days
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class PermitService:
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

    def apply(self, number, kind, applicant, street, today):
        """The office has 30 working days to decide."""
        decide_by = add_working_days(self.db, today, 30)
        return self.create(
            number=number, kind=kind, applicant=applicant, street=street, applied_on=today, decide_by=decide_by
        )

    def search(self, text):
        if len(text.strip()) < 3:
            raise Invalid("search for at least three letters")
        return queries.search(self.db, self.town, text.strip())
