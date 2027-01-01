"""Who is working, and for which town."""
from dataclasses import dataclass

from .errors import NotAllowed

ROLES = {"reader": 0, "clerk": 1, "manager": 2}


@dataclass(frozen=True)
class Session:
    town_id: int
    user: str
    role: str = "clerk"

    def needs(self, role):
        if ROLES[self.role] < ROLES[role]:
            raise NotAllowed(f"this needs the role {role}")
