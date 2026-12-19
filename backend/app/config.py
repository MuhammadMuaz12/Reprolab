import os
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("REPROLAB_DATA_DIR", str(BACKEND_DIR / "data"))).expanduser().resolve()
DATABASE_URL = f"sqlite:///{(DATA_DIR / 'reprolab.db').as_posix()}"
MAX_UPLOAD_BYTES = int(os.getenv("REPROLAB_MAX_UPLOAD_MB", "20")) * 1024 * 1024
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "REPROLAB_CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]
