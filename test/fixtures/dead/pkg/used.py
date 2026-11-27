def helper():
    return _inner()


def _inner():
    return 1


def forgotten():
    return 2


class Unused:
    def method(self):
        return 3
