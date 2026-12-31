"""What readers have borrowed."""
NAME = "loans"
FIRST_STATUS = "lent"
STEPS = {
    "lent": ("returned", "lost"),
    "returned": (),
    "lost": (),
}
FIELDS = ("card", "title", "lent_on", "due_on")

TABLE = """
create table if not exists loans (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    card integer not null,
    title text not null,
    lent_on text not null,
    due_on text not null,
    status text not null
);
create index if not exists loans_town on loans (town_id, status);
"""
