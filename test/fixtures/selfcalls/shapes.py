class Base:
    def describe(self):
        return self.name()

    def name(self):
        return "base"

    @staticmethod
    def make():
        return Base()


class Circle(Base):
    def area(self):
        return self.radius() * 2

    def radius(self):
        return 1

    def name(self):
        return super().name() + "circle"

    def report(self):
        self.describe()
        return Circle.make()

    def label(self):
        return self.title

    def twin(this):
        return this.radius()


def top():
    return Circle.radius(None)
