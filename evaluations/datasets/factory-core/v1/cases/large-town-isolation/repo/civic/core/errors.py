class CivicError(Exception):
    """Something that the person at the counter can understand and solve."""


class NotFound(CivicError):
    def __init__(self, what, key):
        super().__init__(f"{what} {key} does not exist")


class WrongStatus(CivicError):
    def __init__(self, before, after):
        super().__init__(f"{before} cannot become {after}")


class NotAllowed(CivicError):
    pass


class Invalid(CivicError):
    pass
