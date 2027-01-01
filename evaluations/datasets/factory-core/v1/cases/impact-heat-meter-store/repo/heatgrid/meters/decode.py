"""Telegrams look like `HM;4711;2026-01-31T23:45;0018233.4;OK*5C`, with a checksum over all before the star."""
import sys
from typing import NamedTuple


class Telegram(NamedTuple):
    meter: str
    at: str
    kwh: float
    status: str


def checksum(text):
    total = 0
    for byte in text.encode("ascii"):
        total ^= byte
    return f"{total:02X}"


def decode(line):
    body, star, check = line.strip().rpartition("*")
    if not star or checksum(body) != check:
        raise ValueError(f"wrong checksum: {line.strip()}")
    kind, meter, at, kwh, status = body.split(";")
    if kind != "HM":
        raise ValueError(f"not a heat meter: {kind}")
    return Telegram(meter, at, float(kwh), status)


def main():
    for line in sys.stdin:
        print(*decode(line), sep="\t")
