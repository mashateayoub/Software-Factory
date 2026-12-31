"""Heat needed for the coming days, from the weather forecast."""
import argparse

from .degree_days import INDOOR, LIMIT, load_temperatures


def forecast(temperatures, kwh_per_degree_day, base_kwh):
    return {
        day: round(base_kwh + (kwh_per_degree_day * (INDOOR - t) if t < LIMIT else 0), 1)
        for day, t in sorted(temperatures.items())
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("weather")
    parser.add_argument("--per-degree-day", type=float, default=410.0)
    parser.add_argument("--base", type=float, default=2300.0)
    args = parser.parse_args()
    for day, kwh in forecast(load_temperatures(args.weather), args.per_degree_day, args.base).items():
        print(day, kwh)
