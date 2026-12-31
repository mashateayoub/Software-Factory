class Bins:
    """How many pieces of each article lie in each bin."""

    def __init__(self, stock):
        self.stock = {name: dict(articles) for name, articles in stock.items()}

    def count(self, bin_name, article):
        return self.stock[bin_name].get(article, 0)
