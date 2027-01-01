from .errors import WrongStatus


def check_step(steps, before, after):
    """`steps` maps each status to the ones that may follow it."""
    if after not in steps.get(before, ()):
        raise WrongStatus(before, after)
