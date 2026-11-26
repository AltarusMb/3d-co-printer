"""Backend dell'app Stampante 3D condivisa (FastAPI + SQLite + motore dei conti)."""
import os
import sys

# Il motore dei conti sta in ../../motore (in Docker: /app/motore)
_MOTORE = os.environ.get("STAMPANTE_MOTORE",
                         os.path.join(os.path.dirname(__file__), "..", "..", "motore"))
if os.path.isdir(_MOTORE) and _MOTORE not in sys.path:
    sys.path.insert(0, os.path.abspath(_MOTORE))

__version__ = "1.0.0"
