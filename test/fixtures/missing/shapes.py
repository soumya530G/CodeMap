class Base:
    def area(self):
        return 1

    def describe(self):
        return self.area()


class Circle(Base):
    def __init__(self):
        self.callback = None
        self.cb2 = lambda: 0

    def run(self):
        self.aera()
        self.describe()
        self.callback()
        self.cb2()
