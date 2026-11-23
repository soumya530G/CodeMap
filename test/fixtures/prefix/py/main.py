from fastapi import FastAPI
from .routers import items
from .routers.bp import bp

app = FastAPI()
app.include_router(items.router, prefix='/v1')
app.register_blueprint(bp)
