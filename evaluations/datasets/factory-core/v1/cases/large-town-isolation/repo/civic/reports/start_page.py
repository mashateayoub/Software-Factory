"""The first thing that the staff of a town see in the morning."""
from ..defects import queries as defects
from ..loans import queries as loans
from ..parking import queries as parking
from ..permits import queries as permits


def start_page(db, session, today):
    town = session.town_id
    return {
        "open_defects": defects.count_open(db, town),
        "late_permits": len(permits.late(db, town, today)),
        "overdue_loans": len(loans.overdue(db, town, today)),
        "parking_permits": len(parking.with_status(db, town, "valid")),
    }
