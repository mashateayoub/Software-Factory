def move(bins, article, source, target, quantity):
    """Move pieces between bins. Raises KeyError for an unknown bin, ValueError for too few pieces."""
    available = bins.count(source, article)
    there = bins.count(target, article)
    if quantity <= 0 or quantity > available:
        raise ValueError(f"cannot move {quantity} of {available}")
    if source == target:
        return
    bins.stock[source][article] = available - quantity
    bins.stock[target][article] = there + quantity
