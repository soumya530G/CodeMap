def decorate(cls):
    return cls


class Template:
    def run(self):
        self.step()


class Impl(Template):
    def step(self):
        return 1


@decorate
class Decorated:
    def go(self):
        self.added_by_the_decorator()


class Meta(metaclass=type):
    def go(self):
        self.added_by_the_metaclass()
