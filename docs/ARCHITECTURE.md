# Architecture

## Components

```
┌──────────────────────────┐   ┌────────────────────────┐
│ React web (Vite)         │   │ Expo mobile (RN)       │
│ MapLibre, Recharts,      │   │ MapLibre in WebView,   │
│ Tailwind                 │   │ native uploads         │
└───────────┬──────────────┘   └───────────┬────────────┘
            │ HTTPS /api + WSS            │
            ▼                              ▼
        ┌──────────────────────────────────────┐
        │ FastAPI                              │
        │ auth · projects · uploads · layers   │
        │ areas · analysis · reports · export  │
        └───────┬───────────────┬──────────────┘
                │               │
        ┌───────▼───────┐   ┌───▼─────────────────┐
        │ SQLAlchemy DB │   │ GIS/AI services     │
        │ users/projects│   │ ingest, analysis,   │
        │ layers/areas  │   │ osm, rastervision,  │
        │ runs/versions │   │ analytics, export   │
        └───────────────┘   └───┬─────────────────┘
                                │
                     ┌──────────▼───────────┐
                     │ File storage         │
                     │ uploads, previews,   │
                     │ Overpass cache       │
                     └──────────────────────┘
```

## Database schema (SQLAlchemy models)

| Table | Purpose | Key fields |
| --- | --- | --- |
| `users` | accounts, roles, theme | email (unique), password_hash, role, reset_token |
| `projects` | analysis workspace | owner_id, name, bbox, center, settings (last analysis summary), archived |
| `project_members` | project sharing | project_id, user_id, role (editor/viewer) |
| `uploads` | upload history | original_name, stored_path, format, status, crs, warnings |
| `layers` | parsed GIS layers | kind (vector/raster), geom_type, feature_count, data (GeoJSON), meta (bbox, preview) |
| `areas` | sections | area_code, category, geometry (GeoJSON), area_sqm, stats (JSON), confidence, source, method |
| `analysis_runs` | background jobs | status, progress, stage, params, result, error |
| `versions` | history | label, snapshot (areas JSON) |
| `audit_logs` | traceability | user_id, project_id, action, detail |

Areas keep per-section statistics in `stats`: `residential_pct`, `industrial_pct`,
`commercial_pct`, `agricultural_pct`, `green_pct`, `institutional_pct`, `water_pct`,
`vacant_pct`, `road_coverage_pct`, `road_length_m`, `building_count`,
`building_footprint_sqm`, `building_density_per_ha`, `population`, `area_hectares`,
`area_acres`, `utm_epsg`.

## Analysis pipeline

1. **Collect** all vector features from the project's layers. Classify each feature from
   its own attributes (`classification` in `services/classify.py`). No attribute means no class.
2. **Optional OSM enrichment** for the project bbox through the Overpass API (cached 7 days,
   skipped above 0.35 deg²). Roads, buildings, land use and amenities come back as features.
3. **Extent**: union of polygon features; else convex hull of all geometry; else the raster
   georeference bbox. A local UTM projection is chosen from the centroid so lengths and areas
   are metric.
4. **Roads**: features classified `road` (or all lines, with a warning, if no road class
   exists). Total length, density, intersections (nodes with degree ≥ 3), connected components,
   and a hierarchy histogram are computed.
5. **Segmentation**: roads are buffered by `road_buffer_m/2` and subtracted from the extent.
   Remaining polygons become sections (slivers below `min_area_sqm` are dropped). If no
   usable road network exists, a labelled grid fallback splits the extent into
   `grid_size × grid_size` cells.
6. **Classification per section**: intersection with each land-use class union gives
   percentages. A dominant class ≥ 55% wins; two strong classes produce `mixed`; no evidence
   produces `unclassified` with low confidence. Image heuristics are used only when there is no
   vector land use, with confidence ≤ 0.32.
7. **Buildings**: polygon footprints and building points are counted per section with a
   Shapely STRtree; footprint area gives coverage.
8. **Road coverage / access**: buffered road area per section plus road length within 10 m.
9. **Output**: sections are written to the database, the previous snapshot becomes a version,
   the summary is stored in `project.settings.last_analysis`, and a new version is created.

### Confidence

| Source | Typical confidence |
| --- | --- |
| Uploaded attributes with tagged land use | 0.85–0.95 |
| OSM land use | 0.72 |
| Image heuristics (no service) | 0.32 |
| Geometry only / grid fallback | 0.1–0.15 |

The UI shows confidence for every section and repeats the data-quality notes in the report.

## Image and ML

`services/rastervision.py` reads the raster with Pillow and scores 8×8 tiles by colour and
edge density. It only runs when a geographic bbox is known. If `ML_SEGMENTATION_URL` is set,
the image is posted to that service and its GeoJSON classes are used instead (contract in
`API.md`). Candidates are labelled "candidate" and never mixed into verified land use.

## Background jobs and progress

`services/jobs.py` uses a `ThreadPoolExecutor` with its own database session per job.
Progress is written to `analysis_runs`. The web client subscribes to
`/api/ws?token=...&project_id=...`; the endpoint sends the latest run state every second and
the client also polls `/api/runs/{id}` as a fallback. One worker process is assumed because the
queue is in memory.

## Frontend structure

- `lib/api.ts` — typed API client, token handling, blob export.
- `context/AuthContext.tsx` — session and theme.
- `components/MapView.tsx` — MapLibre map: basemaps, area fills by category, uploaded layers,
  raster overlays (authenticated image fetch), drawing tools, measurement, vertex editing.
- `pages/Workspace.tsx` — three-panel GIS workspace: tools/layers, map, section panel;
  analyze dialog, WebSocket progress, undo/redo, merge/split/delete, export.
- `pages/AnalyticsPage.tsx`, `ReportsPage.tsx`, `SettingsPage.tsx`, `ProfilePage.tsx`.
- Charts use Recharts; all values come from the API, no mock data.

## Security

- PBKDF2-HMAC-SHA256 (120k iterations) password hashes.
- HMAC-signed bearer tokens, 7-day expiry.
- Project access on every endpoint; editor vs viewer enforced; owner-only destructive actions.
- Uploads stored outside the web root; image download checks storage path.
- Input validation with Pydantic; category whitelist; geometry validation with Shapely.
- Audit log for auth, uploads, analysis, edits, version restores and exports.
- Reset tokens are single-use and expire after one hour.

## Scaling path

- Replace SQLite with PostgreSQL (JSON columns map to `JSONB`), add PostGIS for spatial queries.
- Move `run_analysis_job` to Celery/RQ on Redis; keep `analysis_runs` as the status table.
- Use object storage (S3) for uploads instead of local disk.
- Serve raster tiles with a tile server; large rasters are currently previewed, not tiled.
- Add a tile cache/CDN and paginate API lists (areas already support `limit`/`offset`).
