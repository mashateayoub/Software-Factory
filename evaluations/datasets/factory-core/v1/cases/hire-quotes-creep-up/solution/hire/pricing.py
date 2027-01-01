# The items belong to the catalogue, which lives all day: nothing here may change them.

SEASON = range(5, 10)  # May to September
SEASON_PERCENT = 15
FREE_DELIVERY_FROM = 14


def seasonal(cents):
    """The price per day in the season, half a cent rounded up."""
    return (cents * (100 + SEASON_PERCENT) + 50) // 100


def tiers_for(item, start):
    """The tiers of an item for a hire that starts on this date."""
    if start.month not in SEASON:
        return item["tiers"]
    return [{**tier, "per_day": seasonal(tier["per_day"])} for tier in item["tiers"]]


def per_day(tiers, days):
    """The price per day of the tier that fits this number of days."""
    fitting = [tier for tier in tiers if tier["from_day"] <= days]
    return max(fitting, key=lambda tier: tier["from_day"])["per_day"]


def extra_prices(item, days):
    """What the optional extras of an item cost for a hire of this length."""
    prices = item["optional"]
    if days >= FREE_DELIVERY_FROM and "delivery" in prices:
        return {**prices, "delivery": 0}
    return prices
