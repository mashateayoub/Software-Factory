from civic.core.session import Session
from civic.defects import DefectService
from civic.inspections import InspectionService
from civic.loans import LoanService
from civic.permits import PermitService
from civic.playgrounds import PlaygroundService
from civic.readers import ReaderService

from .base import CivicTest


class Isolation(CivicTest):
    """The second town has a record that looks like the one of the first town."""

    def setUp(self):
        super().setUp()
        self.sessions = [self.clerk, Session(2, "other")]

    def test_permit_search(self):
        for session in self.sessions:
            PermitService(self.db, session).apply("26/001", "tree", "R. Lind", "Mill Lane", "2026-01-05")
        for text in ("26/001", "Lind", "Mill Lane"):
            self.assertEqual([p["town_id"] for p in PermitService(self.db, self.clerk).search(text)], [1])

    def test_open_defects(self):
        for session in self.sessions:
            DefectService(self.db, session).report("sign", "Mill Lane", "2026-01-05")
        self.assertEqual(DefectService(self.db, self.clerk).overview()["open"], 1)

    def test_closing_findings(self):
        ids = []
        for session in self.sessions:
            ground = PlaygroundService(self.db, session).create(name="Park", pieces=2)
            ids.append(InspectionService(self.db, session).record(ground["id"], "2026-01-05", "bolt")["id"])
        self.assertEqual(InspectionService(self.db, self.clerk).repaired(ids), 1)
        self.assertEqual(InspectionService(self.db, self.sessions[1]).get(ids[1])["status"], "open")

    def test_reminders_with_the_same_card_number(self):
        for session, name in zip(self.sessions, ("I. Moss", "J. Reed")):
            reader = ReaderService(self.db, session).register(name, None, "2026-01-01")
            LoanService(self.db, session).lend(reader["card"], "River Birds", "2026-01-01")
        reminders = LoanService(self.db, self.clerk).reminders("2026-02-01")
        self.assertEqual(reminders, ["I. Moss: please return 'River Birds'"])
