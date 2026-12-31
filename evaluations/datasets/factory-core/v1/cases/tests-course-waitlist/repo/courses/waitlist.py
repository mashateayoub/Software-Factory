"""Places and waiting list of one course. The rules are in docs/waiting-list.md."""

from datetime import timedelta


class Course:
    def __init__(self, places, offer_lasts=timedelta(hours=24)):
        self.places = places
        self.offer_lasts = offer_lasts
        self._booked = set()
        self._offers = {}  # person -> time of the offer, oldest first
        self._waiting = []  # (person, member), in the order of joining

    def join(self, person, at, member=False):
        if self.status(person) is not None:
            raise ValueError(f"{person} is already on the course")
        if len(self._booked) + len(self._offers) < self.places:
            self._booked.add(person)
            return "booked"
        self._waiting.append((person, member))
        return "waiting"

    def leave(self, person, at):
        status = self.status(person)
        if status is None:
            raise KeyError(person)
        if status == "waiting":
            self._waiting = [w for w in self._waiting if w[0] != person]
            return None
        if status == "booked":
            self._booked.remove(person)
        else:
            del self._offers[person]
        return self._offer_place(at)

    def accept(self, person, at):
        if person not in self._offers:
            raise ValueError(f"{person} has no offer")
        if self._ended(person, at):
            raise ValueError(f"the offer to {person} has ended")
        del self._offers[person]
        self._booked.add(person)

    def expire(self, at):
        ended = [person for person in self._offers if self._ended(person, at)]
        for person in ended:
            del self._offers[person]
        for _ in ended:
            self._offer_place(at)
        return ended

    def status(self, person):
        if person in self._booked:
            return "booked"
        if person in self._offers:
            return "offered"
        if any(person == waiting for waiting, _ in self._waiting):
            return "waiting"
        return None

    def _ended(self, person, at):
        return at - self._offers[person] > self.offer_lasts

    def _offer_place(self, at):
        if not self._waiting:
            return None
        members = [w for w in self._waiting if w[1]]
        chosen = (members or self._waiting)[0]
        self._waiting.remove(chosen)
        self._offers[chosen[0]] = at
        return chosen[0]
