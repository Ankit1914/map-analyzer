"""Raster metadata and preview. Uses optional libraries, with clear fallbacks."""
from __future__ import annotations

from pathlib import Path

SUPPORTED_IMAGE = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".pdf"}


def _world_file_bbox(path: Path, width: int, height: int) -> list[float] | None:
    for ext in (".tfw", ".jgw", ".pgw", ".wld"):
        wf = path.with_suffix(ext)
        if not wf.exists():
            continue
        try:
            vals = [float(x) for x in wf.read_text().split()]
            if len(vals) < 6:
                continue
            a, _, _, e, c, f = vals[:6]
            left, top = c, f
            right = left + a * width
            bottom = top + e * height
            return [min(left, right), min(top, bottom), max(left, right), max(top, bottom)]
        except Exception:
            continue
    return None


def raster_meta(path: Path) -> dict:
    info: dict = {"meta": {}}
    ext = path.suffix.lower()
    if ext == ".pdf":
        try:
            import fitz  # pymupdf

            doc = fitz.open(str(path))
            page = doc[0]
            pix = page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5))
            preview = path.with_suffix(".preview.png")
            pix.save(str(preview))
            info.update({"width": pix.width, "height": pix.height, "bbox": None,
                         "preview": preview.name, "raster_path": str(preview)})
            info["meta"] = {"pages": doc.page_count, "rendered_preview": True,
                            "note": "PDF map rendered to an image. Provide a geographic bounding box to georeference it."}
            return info
        except Exception as exc:
            info["meta"] = {"error": f"PDF preview unavailable: {exc}"}
            return info

    # GeoTIFF via rasterio when it is installed
    if ext in (".tif", ".tiff"):
        try:
            import rasterio

            with rasterio.open(str(path)) as ds:
                b = ds.bounds
                epsg = ds.crs.to_epsg() if ds.crs else None
                return {"width": ds.width, "height": ds.height, "bbox": [b.left, b.bottom, b.right, b.top],
                        "epsg": epsg, "meta": {"driver": "GTiff", "bands": ds.count,
                                              "crs": str(ds.crs) if ds.crs else "unknown"}}
        except Exception:
            pass

    width = height = None
    try:
        from PIL import Image

        with Image.open(path) as img:
            width, height = img.size
    except Exception:
        pass

    bbox = _world_file_bbox(path, width or 0, height or 0)
    meta = {"note": "No GeoTIFF tags or world file found." if not bbox else "Georeferenced by world file."}
    info.update({"width": width, "height": height, "bbox": bbox, "preview": path.name})
    info["meta"] = meta
    return info
