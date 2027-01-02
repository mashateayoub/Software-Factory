import os


def listing(folder):
    """(name, size in bytes) of the files in a folder, by name."""
    names = sorted(n for n in os.listdir(folder) if os.path.isfile(os.path.join(folder, n)))
    return [(n, os.stat(os.path.join(folder, n)).st_size) for n in names]
