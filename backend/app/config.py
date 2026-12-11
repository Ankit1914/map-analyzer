import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = Path(os.getenv("STORAGE_DIR", str(BASE_DIR / "storage")))
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{(BASE_DIR / 'mapanalyzer.db').as_posix()}")
SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-change-me-mapanalyzer")
TOKEN_TTL_SECONDS = int(os.getenv("TOKEN_TTL_SECONDS", str(7 * 24 * 3600)))

CORS_ORIGINS = [o.strip() for o in os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:8081,http://localhost:8081",
).split(",") if o.strip()]

OSM_OVERPASS_URL = os.getenv("OSM_OVERPASS_URL", "https://overpass-api.de/api/interpreter")
OSM_ENABLED = os.getenv("OSM_ENABLED", "true").lower() == "true"

# Optional external deep-learning segmentation service. Contract documented in docs/API.md.
ML_SEGMENTATION_URL = os.getenv("ML_SEGMENTATION_URL", "")
ML_SEGMENTATION_TOKEN = os.getenv("ML_SEGMENTATION_TOKEN", "")

DEV_RETURN_RESET_TOKEN = os.getenv("DEV_RETURN_RESET_TOKEN", "true").lower() == "true"

MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "512"))
