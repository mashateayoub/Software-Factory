from civic.bookings import BookingService
from civic.core.errors import Invalid, NotAllowed, NotFound
from civic.core.session import Session
from civic.defects import DefectService
from civic.events import EventService
from civic.halls import HallService
from civic.inspections import InspectionService
from civic.loans import LoanService
from civic.permits import PermitService
from civic.playgrounds import PlaygroundService
from civic.readers import ReaderService
from civic.reports.operator import largest_towns, records_per_table

from .base import CivicTest


class Services(CivicTest):
    def test_a_hall_is_booked_once(self):
        hall = HallService(self.db, self.clerk).create(name="Old School", seats=80, hour_cents=2500, kitchen=1)
        bookings = BookingService(self.db, self.clerk)
        a, b = (
            bookings.create(hall_id=hall["id"], day="2026-05-01", from_hour=h, to_hour=h + 3, booked_by="Choir")
            for h in (10, 12)
        )
        bookings.confirm(a["id"])
        with self.assertRaises(Invalid):
            bookings.confirm(b["id"])

    def test_permits_are_decided_in_30_working_days(self):
        self.db.execute("insert into holidays values ('2026-05-01', 'Labour Day')")
        permits = PermitService(self.db, self.clerk)
        permit = permits.apply("26/001", "building", "R. Lind", "Mill Lane", "2026-04-20")
        self.assertEqual(permit["decide_by"], "2026-06-02")
        for text in ("26/001", "lind", "mill"):
            self.assertEqual(permits.search(text), [permit])
        self.assertEqual(permits.search("Hill Road"), [])

    def test_the_same_defect_is_kept_once(self):
        defects = DefectService(self.db, self.clerk)
        first = defects.report("pothole", "Mill Lane", "2026-03-01")
        self.assertEqual(defects.report("pothole", "Mill Lane", "2026-03-02"), first)
        defects.report("sign", "Mill Lane", "2026-03-02")
        self.assertEqual(defects.overview(), {"open": 2, "oldest": "2026-03-01"})

    def test_danger_closes_a_playground(self):
        playgrounds = PlaygroundService(self.db, self.clerk)
        ground = playgrounds.create(name="Park", pieces=6)
        inspections = InspectionService(self.db, self.clerk)
        finding = inspections.record(ground["id"], "2026-03-01", "loose chain", danger=True)
        self.assertEqual(playgrounds.get(ground["id"])["status"], "closed")
        self.assertEqual(inspections.repaired([finding["id"]]), 1)
        self.assertEqual(inspections.repaired([finding["id"]]), 0)

    def test_overdue_loans_are_reminded(self):
        reader = ReaderService(self.db, self.clerk).register("I. Moss", "moss@example.com", "2026-01-01")
        loans = LoanService(self.db, self.clerk)
        loans.lend(reader["card"], "River Birds", "2026-01-02")
        self.assertEqual(loans.reminders("2026-01-30"), [])
        self.assertEqual(loans.reminders("2026-01-31"), ["I. Moss: please return 'River Birds'"])

    def test_large_events_need_a_manager(self):
        events = EventService(self.db, self.clerk)
        event = events.create(title="Harvest", day="2026-09-20", place="Market", visitors=900)
        with self.assertRaises(NotAllowed):
            events.publish(event["id"])
        manager = EventService(self.db, Session(1, "boss", "manager"))
        self.assertEqual(manager.publish(event["id"])["status"], "published")

    def test_a_record_of_another_town_does_not_exist(self):
        hall = HallService(self.db, Session(2, "other")).create(name="Barn", seats=50, hour_cents=900, kitchen=0)
        with self.assertRaises(NotFound):
            HallService(self.db, self.clerk).get(hall["id"])

    def test_the_operator_counts_all_towns(self):
        for town, reports in ((1, 1), (2, 3)):
            for i in range(reports):
                DefectService(self.db, Session(town, "x")).report("sign", f"Road {i}", "2026-03-01")
        self.assertEqual(records_per_table(self.db)["defects"], 4)
        self.assertEqual(largest_towns(self.db), [("Birchmoor", 3), ("Alderford", 1)])
