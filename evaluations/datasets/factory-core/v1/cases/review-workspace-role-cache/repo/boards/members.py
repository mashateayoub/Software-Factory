import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS memberships (
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
    PRIMARY KEY (workspace_id, user_id)
)
"""


class MemberStore:
    def __init__(self, path=":memory:"):
        self._connection = sqlite3.connect(path)
        with self._connection:
            self._connection.execute(SCHEMA)

    def role(self, workspace_id, user_id):
        """The role of a person in a workspace, or None when they are not a member."""
        row = self._connection.execute(
            "SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?", (workspace_id, user_id)
        ).fetchone()
        return row[0] if row else None

    def set_role(self, workspace_id, user_id, role):
        with self._connection:
            self._connection.execute(
                "INSERT INTO memberships (workspace_id, user_id, role) VALUES (?, ?, ?)"
                " ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = excluded.role",
                (workspace_id, user_id, role),
            )

    def remove(self, workspace_id, user_id):
        with self._connection:
            self._connection.execute(
                "DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?", (workspace_id, user_id)
            )

    def close(self):
        self._connection.close()
