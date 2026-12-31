"""Messages go to the event log; the control room screen shows them from there."""
from ..storage.events import EventLog


def notify(settings, meter, message):
    log = EventLog(settings["events"])
    already = any(e["meter"] == meter and e["message"] == message for e in log.read("alert"))
    if not already:
        log.append(settings["today"], "alert", meter=meter, message=message)
    return not already
