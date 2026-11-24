from flask import Flask
from a import top
app = Flask(__name__)


@app.get('/go')
def go_handler():
    top()
