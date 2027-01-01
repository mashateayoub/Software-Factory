class BoardService:
    def __init__(self, access):
        self._access = access
        self._cards = {}

    def cards(self, user_id, workspace_id, board):
        self._access.require(workspace_id, user_id, "view")
        return list(self._cards.get((workspace_id, board), []))

    def add_card(self, user_id, workspace_id, board, title):
        self._access.require(workspace_id, user_id, "edit")
        self._cards.setdefault((workspace_id, board), []).append(title)

    def set_role(self, user_id, workspace_id, member_id, role):
        self._access.require(workspace_id, user_id, "manage")
        self._access.set_role(workspace_id, member_id, role)

    def remove_member(self, user_id, workspace_id, member_id):
        self._access.require(workspace_id, user_id, "manage")
        self._access.remove_member(workspace_id, member_id)
