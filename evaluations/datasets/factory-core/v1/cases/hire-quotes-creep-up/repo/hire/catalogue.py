import json


class UnknownItem(KeyError):
    """The catalogue has no item with this id."""


class Catalogue:
    """The items of a depot. The file is read once, when the first item is needed."""

    def __init__(self, path):
        self._path = path
        self._items = None

    def item(self, item_id):
        if self._items is None:
            with open(self._path, encoding="utf-8") as file:
                self._items = json.load(file)
        try:
            return self._items[item_id]
        except KeyError:
            raise UnknownItem(item_id) from None
