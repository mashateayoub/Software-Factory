"""Postcodes are shared by all towns."""
from .rows import many, one


def place_of(db, code):
    return one(db.execute("select place from postcodes where code = ?", (code,)), "postcode", code)["place"]


def codes_like(db, start):
    return many(db.execute("select code, place from postcodes where code like ? order by code", (start + "%",)))
