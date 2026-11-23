from flask import Flask
from fastapi import APIRouter
app = Flask(__name__)
router = APIRouter()

@app.route("/py/items/<int:item_id>", methods=["GET", "PUT"])
def item(item_id):
    return {}

@router.post("/py/items")
async def create_item():
    return {}
