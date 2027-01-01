"""Permits for building, felling trees and street parties."""
NAME = "permits"
FIRST_STATUS = "applied"
STEPS = {
    "applied": ("granted", "refused", "withdrawn"),
    "granted": ("expired",),
    "refused": (),
    "withdrawn": (),
    "expired": (),
}
FIELDS = ("number", "kind", "applicant", "street", "applied_on", "decide_by")

TABLE = """
create table if not exists permits (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    number text not null,
    kind text not null,
    applicant text not null,
    street text not null,
    applied_on text not null,
    decide_by text,
    status text not null,
    unique (town_id, number)
);
create index if not exists permits_town on permits (town_id, status);
"""
