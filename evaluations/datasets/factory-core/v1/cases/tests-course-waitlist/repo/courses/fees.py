"""Price of a course in cents."""


def fee(base, member=False, sessions_missed=0, sessions=10):
    """Members pay 20 % less. Who starts late does not pay for the sessions that are over."""
    if not 0 <= sessions_missed <= sessions:
        raise ValueError("sessions_missed must be between 0 and sessions")
    price = base * (sessions - sessions_missed) / sessions
    return round(price * 0.8) if member else round(price)
