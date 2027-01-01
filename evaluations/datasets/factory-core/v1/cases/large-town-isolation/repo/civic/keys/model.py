"""Keys of town buildings and who has them."""
NAME = "keys"
FIRST_STATUS = "in_safe"
STEPS = {
    "in_safe": ("handed_out", "lost"),
    "handed_out": ("in_safe", "lost"),
    "lost": (),
}
FIELDS = ("door", "copy", "holder", "since")

TABLE = """
create table if not exists keys (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    door text not null,
    copy integer not null,
    holder text,
    since text,
    status text not null
);
create index if not exists keys_town on keys (town_id, status);
"""
