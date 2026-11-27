from somelib import Thing


class Dyn:
    def __getattr__(self, name):
        return name

    def go(self):
        self.anything()


class Ext(Thing):
    def go(self):
        self.mystery()
