from store import NoteStore


def add(store: NoteStore, text):
    return store.create(text)


def read(store, key):
    return store.get(key)
