from fastapi import FastAPI

app = FastAPI()

@app.get("/auth/roles")
def list_roles():
    return "list_roles"

@app.post("/auth/roles")
def create_role():
    return "create_role"

@app.get("/auth/roles/{id}")
def get_role():
    return "get_role"

@app.put("/auth/roles/{id}")
def update_role():
    return "update_role"

@app.delete("/auth/roles/{id}")
def delete_role():
    return "delete_role"

@app.post("/auth/roles/assign")
def assign_role():
    return "assign_role"

@app.get("/auth/permissions")
def list_permissions():
    return "list_permissions"

@app.post("/auth/permissions")
def create_permission():
    return "create_permission"

@app.get("/auth/me")
def get_me():
    return "get_me"

@app.put("/auth/me")
def update_me():
    return "update_me"

@app.delete("/auth/me")
def delete_me():
    return "delete_me"

@app.post("/auth/login")
def login():
    return "login"

@app.post("/auth/logout")
def logout():
    return "logout"

@app.post("/auth/register")
def register():
    return "register"

@app.post("/auth/refresh")
def refresh():
    return "refresh"

@app.post("/auth/reset-password")
def reset_password():
    return "reset_password"

@app.get("/items")
def list_items():
    return "list_items"

@app.post("/items")
def create_item():
    return "create_item"

@app.get("/items/{id}")
def get_item():
    return "get_item"
