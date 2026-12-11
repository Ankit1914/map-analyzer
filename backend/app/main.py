from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import CORS_ORIGINS, MAX_UPLOAD_MB, ML_SEGMENTATION_URL, OSM_ENABLED, OSM_OVERPASS_URL
from .database import Base, engine
from .routers import analysis, areas, auth, layers, projects, reports, uploads
from .services.ingest import SUPPORTED

Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Map Analyzer API",
    version="1.0.0",
    description=(
        "Geo-spatial analysis platform: upload map data, detect roads and land use, segment regions, "
        "edit boundaries, compute statistics and export results. Interactive docs at /docs."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

app.include_router(auth.router, prefix="/api")
app.include_router(projects.router, prefix="/api")
app.include_router(uploads.router, prefix="/api")
app.include_router(layers.router, prefix="/api")
app.include_router(analysis.router, prefix="/api")
app.include_router(areas.router, prefix="/api")
app.include_router(reports.router, prefix="/api")


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "map-analyzer", "version": app.version,
            "max_upload_mb": MAX_UPLOAD_MB, "osm_enabled": OSM_ENABLED,
            "osm_endpoint": OSM_OVERPASS_URL,
            "segmentation_service": bool(ML_SEGMENTATION_URL)}


@app.get("/api/formats")
def formats():
    return {"formats": [{"ext": k, "label": v} for k, v in SUPPORTED.items()],
            "max_upload_mb": MAX_UPLOAD_MB,
            "raster_georeference_required": True,
            "segmentation_service_configured": bool(ML_SEGMENTATION_URL)}


@app.exception_handler(Exception)
async def unhandled(request, exc):
    return JSONResponse(status_code=500, content={"detail": f"Server error: {exc}"})
