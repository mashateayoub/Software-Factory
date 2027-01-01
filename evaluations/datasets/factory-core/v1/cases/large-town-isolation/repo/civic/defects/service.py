"""Rules for defects."""
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class DefectService:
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

    def report(self, kind, street, today, note=None):
        """The same defect is often reported by several people: the first report counts."""
        for known in queries.on_street(self.db, self.town, street):
            if known["kind"] == kind:
                return known
        return self.create(kind=kind, street=street, reported_on=today, note=note)

    def overview(self):
        return {"open": queries.count_open(self.db, self.town), "oldest": queries.oldest_open(self.db, self.town)}
