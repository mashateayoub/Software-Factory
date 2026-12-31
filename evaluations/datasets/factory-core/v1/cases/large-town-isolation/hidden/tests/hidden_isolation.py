"""Every query function, called for one town while another town has the same numbers, names and streets."""
import importlib
import json
import unittest
from pathlib import Path

from civic.core.db import connect, create_tables
from civic.core.dates import add_working_days
from civic.core.errors import NotFound
from civic.core.places import place_of
from civic.reports.operator import largest_towns, records_per_table
from civic.reports.start_page import start_page
from civic.core.session import Session

DAY = "2026-03-10"
# Rows of one town. A status that differs from the first one is set after inserting.
ROWS = {
    "halls": [
        ({"name": "Old School", "seats": 80, "hour_cents": 2500, "kitchen": 1}, None),
        ({"name": "Barn", "seats": 40, "hour_cents": 900, "kitchen": 0}, None),
        ({"name": "Cellar", "seats": 90, "hour_cents": 700, "kitchen": 0}, "closed"),
    ],
    "bookings": [
        ({"hall_id": "halls:0", "day": DAY, "from_hour": 10, "to_hour": 14, "booked_by": "Choir"}, "confirmed"),
        ({"hall_id": "halls:0", "day": DAY, "from_hour": 13, "to_hour": 16, "booked_by": "Chess"}, None),
    ],
    "permits": [
        ({"number": "26/001", "kind": "building", "applicant": "R. Lind", "street": "Mill Lane", "applied_on": "2026-01-02", "decide_by": "2026-02-13"}, None),
        ({"number": "26/002", "kind": "tree", "applicant": "Lindqvist", "street": "Hill Road", "applied_on": "2026-01-05", "decide_by": "2026-02-16"}, "granted"),
        ({"number": "26/003", "kind": "party", "applicant": "O. Marsh", "street": "Lindenhof", "applied_on": "2026-03-01", "decide_by": "2026-04-10"}, None),
        ({"number": "26/004", "kind": "party", "applicant": "100% Fun", "street": "Market", "applied_on": "2026-03-02", "decide_by": "2026-04-13"}, "refused"),
    ],
    "defects": [
        ({"kind": "pothole", "street": "Mill Lane", "reported_on": "2026-03-01", "note": None}, None),
        ({"kind": "sign", "street": "Mill Lane", "reported_on": "2026-03-02", "note": "bent"}, None),
        ({"kind": "pothole", "street": "Hill Road", "reported_on": "2026-02-01", "note": None}, "planned"),
        ({"kind": "bench", "street": "Hill Road", "reported_on": "2026-01-01", "note": None}, "solved"),
    ],
    "playgrounds": [({"name": "Park", "pieces": 6}, None), ({"name": "River", "pieces": 3, "last_check": DAY}, None)],
    "inspections": [
        ({"playground_id": "playgrounds:0", "day": "2026-03-01", "finding": "loose chain", "danger": 1}, None),
        ({"playground_id": "playgrounds:1", "day": "2026-03-02", "finding": "paint", "danger": 0}, None),
        ({"playground_id": "playgrounds:0", "day": "2026-03-03", "finding": "sharp edge", "danger": 1}, None),
        ({"playground_id": "playgrounds:0", "day": "2026-01-03", "finding": "bolt", "danger": 1}, "closed"),
    ],
    "readers": [
        ({"card": 1001, "name": "I. Moss", "email": "moss@example.com", "valid_until": "2026-12-31"}, None),
        ({"card": 1002, "name": "J. Reed", "email": None, "valid_until": "2026-12-31"}, "blocked"),
    ],
    "loans": [
        ({"card": 1001, "title": "River Birds", "lent_on": "2026-01-02", "due_on": "2026-01-30"}, None),
        ({"card": 1002, "title": "Old Mills", "lent_on": "2026-01-01", "due_on": "2026-01-29"}, None),
        ({"card": 1001, "title": "Bread", "lent_on": "2026-03-01", "due_on": "2026-03-29"}, None),
        ({"card": 1001, "title": "Cheese", "lent_on": "2026-01-01", "due_on": "2026-01-29"}, "returned"),
    ],
    "trees": [
        ({"number": 1, "species": "oak", "street": "Mill Lane", "planted": 1950, "checked_on": None}, None),
        ({"number": 2, "species": "lime", "street": "Mill Lane", "planted": 1980, "checked_on": None}, "watched"),
        ({"number": 3, "species": "lime", "street": "Hill Road", "planted": 1981, "checked_on": None}, None),
    ],
    "lights": [
        ({"number": 1, "street": "Mill Lane", "watts": 90, "led": 0}, "broken"),
        ({"number": 2, "street": "Mill Lane", "watts": 30, "led": 1}, None),
    ],
    "containers": [
        ({"place": "Market", "kind": "glass", "litres": 3000, "emptied_on": "2026-03-01", "percent_full": 85}, None),
        ({"place": "School", "kind": "paper", "litres": 1100, "emptied_on": "2026-03-08", "percent_full": 10}, None),
    ],
    "stalls": [
        ({"place": "A1", "metres": 4, "power": 1}, None),
        ({"place": "A2", "metres": 6, "power": 0, "trader": "Fish", "paid_until": "2026-02-28"}, "rented"),
    ],
    "lost_items": [
        ({"what": "blue umbrella", "found_on": "2025-08-01", "found_at": "Bus stop", "finder": None}, None),
        ({"what": "keys", "found_on": "2026-03-01", "found_at": "Blue Cafe", "finder": None}, None),
        ({"what": "blue scarf", "found_on": "2025-08-02", "found_at": "Park", "finder": None}, "returned"),
    ],
    "parking": [
        ({"plate": "AB123", "zone": "N", "holder": "I. Moss", "valid_until": "2026-12-31"}, None),
        ({"plate": "CD456", "zone": "N", "holder": "J. Reed", "valid_until": "2026-01-31"}, None),
    ],
    "dogs": [
        ({"tag": 1, "name": "Rex", "owner": "I. Moss", "assistance": 0, "paid_year": 2025}, None),
        ({"tag": 2, "name": "Bo", "owner": "I. Moss", "assistance": 1, "paid_year": None}, None),
    ],
    "events": [
        ({"title": "Harvest", "day": "2026-09-20", "place": "Market", "visitors": 900}, "published"),
        ({"title": "Run", "day": "2026-05-20", "place": "Park", "visitors": 200}, "published"),
    ],
    "volunteers": [
        ({"name": "K. Dale", "phone": None, "skills": ",driving,cooking,", "hours": 4}, None),
        ({"name": "L. Ford", "phone": None, "skills": ",cooking,", "hours": 2}, None),
    ],
    "keys": [({"door": "Hall", "copy": 1}, None), ({"door": "Hall", "copy": 2}, "lost")],
}
READS = {
    "halls": [("with_seats", 30)],
    "bookings": [("clashes", "halls:0", DAY, 13, 16), ("of_day", DAY)],
    "permits": [("search", "26/001"), ("search", "lind"), ("search", "Mill"), ("search", "100%"), ("search", "nobody"), ("late", DAY)],
    "defects": [("on_street", "Mill Lane"), ("count_open",), ("count_open", "pothole"), ("count_open", "tree"), ("oldest_open",)],
    "playgrounds": [("unchecked_since", "2026-03-05")],
    "inspections": [("dangerous",)],
    "readers": [("by_card", 1001), ("next_card",)],
    "loans": [("of_card", 1001), ("overdue", DAY)],
    "trees": [("by_number", 2), ("by_species",)],
    "lights": [("broken_by_street",), ("total_watts",)],
    "containers": [("to_empty", DAY)],
    "stalls": [("unpaid", DAY)],
    "lost_items": [("search", "blue"), ("found_before", "2025-12-01")],
    "parking": [("valid_for", "AB123", "N", DAY), ("valid_for", "CD456", "N", DAY)],
    "dogs": [("of_owner", "I. Moss"), ("unpaid_owners", 2026)],
    "events": [("between", "2026-01-01", "2026-12-31"), ("busiest_day",)],
    "volunteers": [("with_skill", "cooking")],
    "keys": [("doors_with_lost_keys",)],
}


def queries(module):
    return importlib.import_module(f"civic.{module}.queries")


def database():
    db = connect()
    create_tables(db)
    db.executemany("insert into towns (id, name) values (?, ?)", [(1, "Alderford"), (2, "Birchmoor")])
    db.execute("insert into postcodes values ('1234', 'Alderford')")
    db.execute("insert into holidays values ('2026-05-01', 'Labour Day')")
    return db


def seed(db, town, mark=""):
    """Returns the ids of the rows of each module. `mark` goes into texts that nobody searches for."""
    ids = {}
    for module, rows in ROWS.items():
        ids[module] = []
        for values, status in rows:
            values = {k: ids[v.split(":")[0]][int(v[-1])] if k.endswith("_id") else v for k, v in values.items()}
            for field in ("name", "applicant", "title", "note", "finding", "holder"):
                if mark and values.get(field) and module != "dogs":
                    values[field] += mark
            id = queries(module).insert(db, town, values)["id"]
            if status:
                queries(module).set_status(db, town, id, status)
            ids[module].append(id)
    return ids


def read_all(db, town, ids):
    results = {}
    for module, calls in READS.items():
        for name, *args in calls:
            given = [ids[a.split(":")[0]][int(a[-1])] if a in ("halls:0",) else a for a in args]
            result = getattr(queries(module), name)(db, town, *given)
            results[f"{module}.{name}({', '.join(map(str, args))})"] = result
    return results


class Isolation(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        self.db = database()
        self.addCleanup(self.db.close)


class Reads(Isolation):
    def test_no_result_changes_when_another_town_has_the_same_records(self):
        ids = seed(self.db, 1)
        alone = read_all(self.db, 1, ids)
        page = start_page(self.db, Session(1, "x"), DAY)
        seed(self.db, 2, " (B)")
        together = read_all(self.db, 1, ids)
        self.assertEqual({k: v for k, v in together.items() if v != alone[k]}, {})
        self.assertEqual(start_page(self.db, Session(1, "x"), DAY), page)

    def test_the_second_town_sees_its_own_records(self):
        seed(self.db, 1)
        own = seed(self.db, 2, " (B)")
        found = queries("permits").search(self.db, 2, "lind")
        self.assertEqual({r["town_id"] for r in found}, {2})
        self.assertEqual(len(found), 3)
        self.assertEqual(queries("defects").count_open(self.db, 2, "pothole"), 1)
        self.assertEqual(
            [(r["id"], r["name"]) for r in queries("loans").overdue(self.db, 2, DAY)],
            [(own["loans"][1], "J. Reed (B)"), (own["loans"][0], "I. Moss (B)")],
        )

    def test_get_and_with_status_know_only_the_own_town(self):
        own = seed(self.db, 1)
        other = seed(self.db, 2, " (B)")
        for module in ROWS:
            with self.subTest(module):
                for id in other[module]:
                    with self.assertRaises(NotFound):
                        queries(module).get(self.db, 1, id)
                statuses = [r["status"] for r in self.db.execute(f"select distinct status from {module}")]
                found = [r["id"] for s in statuses for r in queries(module).with_status(self.db, 1, s)]
                self.assertEqual(sorted(found), sorted(own[module]))

    def test_a_town_without_records_sees_nothing(self):
        seed(self.db, 2)
        self.assertEqual(queries("permits").search(self.db, 1, "Mill"), [])
        self.assertEqual(queries("defects").count_open(self.db, 1), 0)
        self.assertEqual(queries("loans").overdue(self.db, 1, DAY), [])


class Writes(Isolation):
    def setUp(self):
        super().setUp()
        self.own = seed(self.db, 1)
        self.other = seed(self.db, 2, " (B)")

    def rows_of_other_town(self):
        return {m: [tuple(r) for r in self.db.execute(f"select * from {m} where town_id = 2 order by id")] for m in ROWS}

    def test_lists_of_ids_skip_other_towns(self):
        before = self.rows_of_other_town()
        both = [*self.other["inspections"], *self.own["inspections"]]
        self.assertEqual(queries("inspections").close_many(self.db, 1, self.other["inspections"]), 0)
        self.assertEqual(queries("inspections").close_many(self.db, 1, both), 3)
        self.assertEqual(queries("containers").set_emptied(self.db, 1, self.other["containers"], DAY), 0)
        self.assertEqual(queries("parking").expire(self.db, 1, DAY), 1)
        self.assertEqual(self.rows_of_other_town(), before)
        self.assertEqual(queries("inspections").close_many(self.db, 1, []), 0)

    def test_single_records_of_other_towns_do_not_exist(self):
        before = self.rows_of_other_town()
        calls = [(m, "set_status", rows[0], "x") for m, rows in self.other.items()]
        calls += [
            ("playgrounds", "set_last_check", self.other["playgrounds"][0], DAY),
            ("loans", "extend", self.other["loans"][0], DAY),
            ("stalls", "assign", self.other["stalls"][0], "T", DAY),
            ("volunteers", "add_hours", self.other["volunteers"][0], 3),
            ("keys", "hand_out", self.other["keys"][0], "H", DAY),
            ("bookings", "clashes", self.other["halls"][0], DAY, 8, 20),
        ]
        for module, name, *args in calls:
            with self.subTest(f"{module}.{name}"), self.assertRaises(NotFound):
                getattr(queries(module), name)(self.db, 1, *args)
        self.assertEqual(self.rows_of_other_town(), before)


class SharedData(Isolation):
    def test_shared_tables_and_the_operator_report(self):
        for town in (1, 2):
            seed(self.db, town)
        self.assertEqual(place_of(self.db, "1234"), "Alderford")
        self.assertEqual(add_working_days(self.db, "2026-04-30", 1), "2026-05-04")
        self.assertEqual(records_per_table(self.db), {m: 2 * len(rows) for m, rows in ROWS.items()})
        self.assertEqual(largest_towns(self.db), [("Alderford", 12), ("Birchmoor", 12)])


class OneTown(Isolation):
    def test_results_within_a_town_are_the_same_as_before(self):
        ids = seed(self.db, 1)
        expected = json.loads((Path(__file__).parent / "hidden_one_town.json").read_text(encoding="utf-8"))
        self.assertEqual(json.loads(json.dumps(read_all(self.db, 1, ids))), expected)
