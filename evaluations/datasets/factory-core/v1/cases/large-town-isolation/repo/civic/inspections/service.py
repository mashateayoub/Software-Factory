"""Rules for inspections."""
from ..playgrounds import queries as playgrounds
from ..core.errors import Invalid
from ..core.states import check_step
from . import queries
from .model import FIELDS, STEPS


class InspectionService:
    def __init__(self, db, session):
        self.db = db
        self.session = session
        self.town = session.town_id

    def create(self, **values):
        self.session.needs("clerk")
        unknown = set(values) - set(FIELDS)
        if unknown:
            raise Invalid(f"unknown fields: {', '.join(sorted(unknown))}")
        playgrounds.get(self.db, self.town, values["playground_id"])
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

    def record(self, playground_id, day, finding, danger=False):
        """A dangerous finding closes the playground at once."""
        playground = playgrounds.get(self.db, self.town, playground_id)
        created = self.create(playground_id=playground_id, day=day, finding=finding, danger=int(danger))
        playgrounds.set_last_check(self.db, self.town, playground_id, day)
        if danger and playground["status"] == "open":
            playgrounds.set_status(self.db, self.town, playground_id, "closed")
        return created

    def repaired(self, ids):
        self.session.needs("clerk")
        return queries.close_many(self.db, self.town, ids)
