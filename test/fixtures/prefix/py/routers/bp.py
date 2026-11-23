from flask import Blueprint
bp = Blueprint('b', __name__, url_prefix='/bp')

@bp.route('/hi')
def hi(): ...
