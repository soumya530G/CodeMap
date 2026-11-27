from base import Engine


class Car(Engine):
    def drive(self):
        return self.start()
