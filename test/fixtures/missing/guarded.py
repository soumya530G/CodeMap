try:
    from lib import ghost_only_on_old_pythons
except ImportError:
    ghost_only_on_old_pythons = None

if False:
    from .nowhere import never_runs

from . import fastlib

print(ghost_only_on_old_pythons, never_runs, fastlib)
