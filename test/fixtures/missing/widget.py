from mixin import Holder, Mixin


class Widget(Mixin):
    def go(self):
        self.helper()
        self.nothing_here()


class Child(Holder):
    def go(self):
        self.hook()
