# API reference

Base URL: `http://<host>:8000/api` · Interactive OpenAPI docs: `/docs` · OpenAPI JSON: `/openapi.json`.

All protected endpoints need `Authorization: Bearer <token>`.
Errors return `{"detail": "<message>"}` with 400/401/403/404/409/413/500.

## Auth

| Method | Path | Body / params | Notes |
| --- | --- | --- | --- |
| POST | `/auth/register` | `{email, name, password}` | First account becomes admin. Returns `{token, user}` |
| POST | `/auth/login` | `{email, password}` | Returns `{token, user}` |
| GET | `/auth/me` | — | User plus project counts |
| PATCH | `/auth/me` | `{name?, theme?}` | Theme `dark`/`light` |
| POST | `/auth/change-password` | `{current_password, new_password}` | Needs current password |
| POST | `/auth/forgot-password` | `{email}` | Creates a 1-hour token; returned only when `DEV_RETURN_RESET_TOKEN=true` |
| POST | `/auth/reset-password` | `{token, password}` | Single use |
| GET | `/auth/audit` | — | My recent actions |

## Projects

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects?archived=false` | Owned + shared |
| POST | `/projects` | `{name, description}` |
| GET | `/projects/{id}` | Includes members and role |
| PATCH | `/projects/{id}` | name, description, archived (owner), private (owner), bbox, center, settings |
| DELETE | `/projects/{id}` | Owner/admin |
| POST | `/projects/{id}/duplicate` | Copies layers and areas |
| GET/POST | `/projects/{id}/members` | `{email, role: editor|viewer}` |
| DELETE | `/projects/{id}/members/{userId}` | Owner |

## Uploads and layers

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/projects/{id}/uploads` | multipart `files[]`, optional form `georef_bbox="w,s,e,n"` |
| GET | `/projects/{id}/uploads` | Upload history |
| DELETE | `/projects/{id}/uploads/{uploadId}` | Removes upload + its layers |
| POST | `/projects/{id}/georeference` | `{layer_id, bbox:[w,s,e,n]}` |
| GET | `/projects/{id}/layers?with_data=true` | Layer list, optionally with GeoJSON |
| GET | `/layers/{id}` | Layer with data |
| PATCH | `/layers/{id}` | `{name?, visible?, color?}` |
| DELETE | `/layers/{id}` | |
| POST | `/layers/{id}/features` | `{type:"Feature", geometry, properties}` |
| DELETE | `/layers/{id}/features/{index}` | |
| POST | `/projects/{id}/layers/annotation` | `{name, geom_type}` |
| GET | `/layers/{id}/image` | Raster preview (auth required) |

Supported upload formats: `shp`, `zip` (shapefile bundle), `geojson`, `json`, `kml`, `kmz`,
`gpx`, `csv`, `gpkg`, `dxf`, `tif`, `tiff`, `png`, `jpg`, `jpeg`, `pdf`.
`GET /formats` lists them with limits.

## Analysis

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/projects/{id}/analyze` | See params below. 409 if a run is already active |
| GET | `/projects/{id}/runs` | Recent runs |
| GET | `/runs/{runId}` | `{status, progress, stage, message, error, result}` |
| POST | `/runs/{runId}/cancel` | Only while queued |

Analyze body:

```json
{
  "fetch_osm": true,
  "road_buffer_m": 12,
  "min_area_sqm": 400,
  "grid_size": 4,
  "include_image_analysis": true,
  "image_bbox": [77.55, 12.93, 77.62, 12.99],
  "image_layer_id": 12,
  "notes": "optional"
}
```

WebSocket: `ws://<host>/api/ws?token=<jwt>&project_id=<id>`
Messages: `{"type":"run_update","runs":[{...}]}` or `{"type":"ping"}` every second.

## Areas

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects/{id}/areas?category=&q=&limit=&offset=&minimal=` | Paginated |
| POST | `/projects/{id}/areas` | Manual polygon: `{geometry, name, category, notes}` |
| GET | `/areas/{id}` | |
| PATCH | `/areas/{id}` | `{name?, category?, notes?, geometry?, stats?, confidence?}`; recalculates area and centroid |
| DELETE | `/areas/{id}` | |
| POST | `/projects/{id}/areas/merge` | `{area_ids:[...], name?, category?}` |
| POST | `/areas/{id}/split` | `{geometry}` cut line (LineString) or polygon |
| DELETE | `/projects/{id}/areas` | Clear all sections (version saved first) |

Categories: `residential, industrial, commercial, agricultural, green, institutional,
water, vacant, mixed, unclassified`.

## Analytics, search, reports

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects/{id}/analytics?category=&area_ids=1,2&min_area_sqm=` | Totals, distribution, sections, recommendations |
| GET | `/projects/{id}/search?q=&category=&lat=&lon=&radius_km=` | Name/code/category/coordinates |
| GET | `/projects/{id}/recommendations` | Rule-based suggestions + disclaimer |
| GET | `/projects/{id}/report` | Full report JSON with methodology |
| POST | `/compare` | `{project_ids:[...]}` → per-category and metric comparison |

## Versions and audit

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects/{id}/versions` | Newest first |
| POST | `/projects/{id}/versions` | `{label}` |
| POST | `/projects/{id}/versions/restore` | `{version_id}` (current state is saved first) |
| GET | `/projects/{id}/versions/{versionId}/compare` | Added/removed codes, area delta |
| GET | `/projects/{id}/audit` | Project activity |

## Export

`POST /projects/{id}/export`

```json
{
  "format": "geojson|kml|csv|xlsx|shp|gpkg|pdf",
  "area_ids": null,
  "layer_ids": null,
  "include_layers": true,
  "title": "Map Analyzer report"
}
```

Response is the file with `Content-Disposition`. CRS is EPSG:4326; shapefile and GeoPackage
write a real CRS definition. GeoPackage and shapefile are delivered as a zip archive.

## Health and formats

`GET /health` → `{status, version, max_upload_mb, osm_enabled, osm_endpoint, segmentation_service}`
`GET /formats` → supported extensions and limits.

## External ML segmentation contract (optional)

Set `ML_SEGMENTATION_URL` and `ML_SEGMENTATION_TOKEN`. The backend sends:

```
POST <ML_SEGMENTATION_URL>
Authorization: Bearer <token>
Content-Type: multipart/form-data
  file: raster image
  bbox: "west,south,east,north"
```

The service must answer JSON:

```json
{
  "features": [
    {"type": "Feature",
     "geometry": {"type": "Polygon", "coordinates": [...]},
     "properties": {"category": "residential", "confidence": 0.81}}
  ],
  "note": "model name and version"
}
```

Coordinates must be WGS84. Allowed categories are the same list as above. If the service
fails, the backend falls back to built-in image heuristics and says so in the run notes.
