def move(bins, article, source, target, quantity):
    """Move pieces between bins. Raises KeyError for an unknown bin, ValueError for too few pieces."""
    available = bins.count(source, article)
    if quantity <= 0 or quantity > available:
        raise ValueError(f"cannot move {quantity} of {available}")
    bins.stock[source][article] = available - quantity
    bins.stock[target][article] = bins.count(target, article) + quantity
