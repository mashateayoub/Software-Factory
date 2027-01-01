ACTIONS = {
    "viewer": frozenset({"view"}),
    "editor": frozenset({"view", "edit"}),
    "owner": frozenset({"view", "edit", "manage"}),
}


class Forbidden(Exception):
    """The person may not do this in the workspace."""


class AccessControl:
    def __init__(self, members):
        self._members = members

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
