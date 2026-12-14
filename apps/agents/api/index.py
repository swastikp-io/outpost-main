import sys
from pathlib import Path

# Ensure src/ is importable when Vercel runs api/index.py without an editable install.
SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from outpost_agents.main import app  # noqa: E402, F401

