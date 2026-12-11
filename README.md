# Map Analyzer

An intelligent geo-spatial analysis platform. Upload map data, detect roads and land use,
split a region into sections, edit boundaries, compute statistics and export the results.

Three deliverables in one repository:

| Folder | What it is |
| --- | --- |
| `backend/` | FastAPI + Shapely/GeoPandas-class GIS engine, SQLite/PostgreSQL, REST + WebSocket |
| `frontend/` | React + TypeScript + Tailwind + MapLibre GL web application |
| `mobile/` | React Native (Expo) app for Android and iOS, same API and data model |
| `docs/` | Architecture notes and API reference |
| `tools/` | Demo dataset generator and an end-to-end API smoke test |

## Architecture

```
React / Expo client
       │  REST + WebSocket (JWT bearer)
       ▼
FastAPI (auth, projects, uploads, layers, areas, analytics, exports)
       │
       ├── Ingest: SHP / GeoJSON / KML-KMZ / GPKG / GeoTIFF / DXF / CSV / PDF / images
       │        └─ CRS detection + reprojection to EPSG:4326 (pyproj)
       ├── Analysis engine (Shapely)
       │        ├─ road detection, buffering, polygonization into blocks
       │        ├─ attribute-based land-use classes with confidence
       │        ├─ OSM enrichment (Overpass API, cached)
       │        ├─ image heuristics / optional ML segmentation service
       │        └─ buildings, road length, intersections, connectivity
       ├─ Application DB (SQLAlchemy): users, projects, members, uploads, layers,
       │  areas, analysis runs, versions, audit log
       └─ Storage: uploaded files and raster previews on disk
```

Details, algorithms and limits: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
API and ML service contract: [`docs/API.md`](docs/API.md).

## Install and run (Windows, macOS, Linux)

Requirements: Python 3.11–3.13, Node.js 20+.

### 1. Backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate   ·   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env      # optional, edit values
uvicorn app.main:app --reload --port 8000
```

- API: http://127.0.0.1:8000/api
- Interactive docs: http://127.0.0.1:8000/docs
- Health: http://127.0.0.1:8000/api/health

The SQLite database and `storage/` are created on first start. The first registered
account becomes the administrator.

### 2. Web app

```bash
cd frontend
npm install
npm run dev
```

Open http://127.0.0.1:5173. Vite proxies `/api` (including WebSocket) to port 8000.

### 3. Mobile app

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android/iOS). Set your server address first:

- Android emulator: `http://10.0.2.2:8000` (already the default in `app.json`)
- iOS simulator or a phone on the same network: `http://<your-computer-ip>:8000`

The app shares accounts, projects, sections and statistics with the web app.

### 4. Demo data and verification

```bash
python tools/make_sample.py     # writes sample_data/ (clearly demo, not real place data)
python tools/smoke_test.py      # full API flow, requires the backend on port 8000
```

The smoke test registers a user, uploads the demo GeoJSON, runs an analysis, edits
(save/merge/split), restores a version, searches, and downloads all export formats.

## Docker

```bash
docker compose up --build
```

- Web: http://localhost:8080
- API: http://localhost:8000/api

Set `SECRET_KEY` in the environment. Data is kept in the `map_data` volume.
PostgreSQL is available as a commented service; install `psycopg[binary]` and set
`DATABASE_URL` to use it.

## What actually works

- Upload, validation and parsing of SHP (+DBF/SHX/PRJ or zip), GeoJSON, KML/KMZ, GPX,
  GeoPackage, CSV (lat/lon), DXF, GeoTIFF/TIFF, PNG/JPEG, PDF (rendered to image).
- CRS detection (`.prj`, GeoJSON `crs`, GeoPackage SRS) and reprojection to WGS84.
- Georeferencing of rasters with a bounding box (upload form or Layers panel).
- Road detection, road-length/density, intersections, connectivity and hierarchy statistics.
- Block segmentation by buffered roads, with a labelled grid fallback when no roads exist.
- Land use from real attributes (`landuse`, `building`, `highway`, `natural`, `leisure`,
  `amenity`, `office`, `shop`) plus OSM enrichment; confidence per section.
- Sections: area (m²/ha/ac), land-use shares, road coverage, building count/density,
  population only when a dataset provides it.
- Editing: rename, recategorise, notes, vertex dragging, add/split/merge/delete sections,
  manual polygons, annotations, undo/redo, automatic version snapshots.
- Analytics with filters, charts, recommendations (clearly labelled as suggestions).
- Versions: list, compare, restore. Audit log per project.
- Exports: GeoJSON, Shapefile (zip with .prj), KML, GeoPackage (zip), CSV, XLSX, PDF report.
- WebSocket run progress with polling fallback; background analysis does not block the UI.
- Auth (PBKDF2 + HMAC tokens), roles, project members, private projects, audit logs.

## Honest limits

- **Land use needs evidence.** A plain road map has no land-use information. The engine then
  reports `unclassified` sections with low confidence instead of guessing. Turn on OSM
  enrichment or upload attributed data for useful classes.
- **Image/PDF analysis is heuristic.** Without a trained segmentation service, image classes
  are conservative colour/edge candidates (confidence ≤ 0.5) and are labelled as such.
  A deep-learning service can be plugged in with `ML_SEGMENTATION_URL` (contract in docs).
- **GeoTIFF**: tag-based CRS reading is used when `rasterio` is installed; otherwise world
  files and manual bounding boxes are used.
- **PostGIS** is not bundled. GeoPackage and shapefile output are real; spatial indexing in the
  app uses Shapely STRtree. Use PostgreSQL + PostGIS for very large multi-user deployments.
- **Job queue** is an in-process thread pool (single server process). For horizontal scaling,
  move `run_analysis_job` to Celery/RQ with Redis; the job state table is already in place.
- **Password reset email** needs an SMTP service. In development the token is returned and
  logged; set `DEV_RETURN_RESET_TOKEN=false` in production.
- **Mobile push notifications** are not configured; progress is shown in-app.

## Deployment notes

- Put the app behind HTTPS; set a strong `SECRET_KEY` and `DEV_RETURN_RESET_TOKEN=false`.
- Restrict `CORS_ORIGINS` to your domain.
- Mount persistent storage for `/data` (uploads, database).
- Run the API with one worker while the in-process queue is used, or move jobs to a queue first.
- Large uploads: increase proxy body limits (nginx config sets 512 MB) and `MAX_UPLOAD_MB`.
- Back up the database file and the storage folder together.
