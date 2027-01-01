import time

from .cache import TimedCache

CACHE_SECONDS = 60
CACHE_ENTRIES = 10_000

ACTIONS = {
    "viewer": frozenset({"view"}),
    "editor": frozenset({"view", "edit"}),
    "owner": frozenset({"view", "edit", "manage"}),
}


class Forbidden(Exception):
    """The person may not do this in the workspace."""


class CachedMembers:
    """A MemberStore that remembers the roles it has read."""

    def __init__(self, members, clock):
        self._members = members
        self._roles = TimedCache(CACHE_SECONDS, CACHE_ENTRIES, clock)

    def role(self, *membership):
        return self._roles.get(membership, lambda: self._members.role(*membership))

    def set_role(self, workspace_id, user_id, role):
        self._members.set_role(workspace_id, user_id, role)
        self._roles.forget((workspace_id, user_id))

    def remove(self, *membership):
        self._members.remove(*membership)
        self._roles.forget(membership)


class AccessControl:
    def __init__(self, members, clock=time.monotonic):
        self._members = CachedMembers(members, clock)

    def allows(self, workspace_id, user_id, action):
        role = self._members.role(workspace_id, user_id)
        return role is not None and action in ACTIONS[role]

    def require(self, workspace_id, user_id, action):
        if not self.allows(workspace_id, user_id, action):
            raise Forbidden(f"not allowed: {action}")

    def set_role(self, workspace_id, user_id, role):
        """Adds a member, or changes the role of one."""
        if role not in ACTIONS:
            raise ValueError(f"unknown role: {role}")
        self._members.set_role(workspace_id, user_id, role)

    def remove_member(self, workspace_id, user_id):
        self._members.remove(workspace_id, user_id)
