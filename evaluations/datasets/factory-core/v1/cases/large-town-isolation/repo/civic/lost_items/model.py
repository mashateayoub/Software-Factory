"""Things that people found and brought to the town hall."""
NAME = "lost_items"
FIRST_STATUS = "kept"
STEPS = {
    "kept": ("returned", "sold"),
    "returned": (),
    "sold": (),
}
FIELDS = ("what", "found_on", "found_at", "finder")

TABLE = """
create table if not exists lost_items (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    what text not null,
    found_on text not null,
    found_at text not null,
    finder text,
    status text not null
);
create index if not exists lost_items_town on lost_items (town_id, status);
"""
