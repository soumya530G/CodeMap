import requests

def go(i):
    requests.get(f"http://localhost:5000/py/items/{i}")
    requests.post("/py/items", json={})
    requests.get("https://example.org/ping")
