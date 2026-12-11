"""Heuristic image analysis for georeferenced scans and satellite images.

Deep-learning segmentation is optional through an external service
(ML_SEGMENTATION_URL). Without it, this module reports conservative
candidate zones with low confidence and says so explicitly.
"""
from __future__ import annotations

import io
from pathlib import Path

import httpx

from ..config import ML_SEGMENTATION_TOKEN, ML_SEGMENTATION_URL
from . import classify

CLASSES = ["green", "water", "vacant", "residential"]


def _tile_class(pixels) -> tuple[str | None, float]:
    import numpy as np

    arr = pixels.astype("float32")
    r, g, b = arr[..., 0].mean(), arr[..., 1].mean(), arr[..., 2].mean()
    total = max(r + g + b, 1.0)
    brightness = total / 3.0
    if b > r * 1.12 and b > g * 1.06 and brightness < 165:
        return "water", 0.5
    if g > r * 1.06 and g > b * 1.04:
        return "green", 0.45
    # edge/texture density proxy for built-up surfaces
    gray = arr.mean(axis=2)
    edges = (np.abs(np.diff(gray, axis=0)).mean() + np.abs(np.diff(gray, axis=1)).mean()) / 2.0
    if edges > 12 and brightness > 90:
        return "residential", 0.35
    if brightness > 195:
        return "vacant", 0.3
    return None, 0.0


def analyze_image(path: Path, bbox: list[float], grid: int = 8) -> dict:
    """Return candidate zones (GeoJSON features in WGS84) plus a clear disclaimer."""
    w, s, e, n = bbox
    result = {
        "method": "image-heuristic",
        "confidence_note": (
            "Image-derived classes are computer-vision candidates, not verified land use. "
            "Confidence is low (0.3-0.5). Confirm with field or reference data."
        ),
        "candidates": [],
        "classes": CLASSES,
        "service": None,
    }
    # Optional deep-learning service first.
    if ML_SEGMENTATION_URL:
        try:
            with httpx.Client(timeout=120) as client:
                with open(path, "rb") as fh:
                    resp = client.post(
                        ML_SEGMENTATION_URL,
                        headers={"Authorization": f"Bearer {ML_SEGMENTATION_TOKEN}"} if ML_SEGMENTATION_TOKEN else {},
                        files={"file": (path.name, fh, "application/octet-stream")},
                        data={"bbox": ",".join(str(v) for v in bbox)},
                    )
                resp.raise_for_status()
                data = resp.json()
                if data.get("features"):
                    result.update({"method": "ml-segmentation", "service": ML_SEGMENTATION_URL,
                                   "candidates": data["features"],
                                   "confidence_note": data.get("note", "Classes from external segmentation model.")})
                    return result
        except Exception as exc:
            result["service_error"] = f"Segmentation service failed ({exc}); used built-in heuristics."

    try:
        from PIL import Image
        import numpy as np

        with Image.open(path) as img:
            img = img.convert("RGB")
            arr = np.asarray(img)
    except Exception as exc:
        result["error"] = f"Image could not be read: {exc}"
        return result

    h, wpx = arr.shape[:2]
    dx, dy = (e - w) / grid, (n - s) / grid
    for gy in range(grid):
        for gx in range(grid):
            y0, y1 = int(gy * h / grid), int((gy + 1) * h / grid)
            x0, x1 = int(gx * wpx / grid), int((gx + 1) * wpx / grid)
            tile = arr[y0:y1, x0:x1]
            if tile.size == 0:
                continue
            category, conf = _tile_class(tile)
            if not category:
                continue
            tw, ts = w + gx * dx, s + (grid - gy - 1) * dy
            te, tn = tw + dx, ts + dy
            result["candidates"].append({
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [[[tw, ts], [te, ts], [te, tn], [tw, tn], [tw, ts]]]},
                "properties": {"category": category, "confidence": conf, "method": "image-heuristic",
                               "label": classify.CATEGORY_LABELS.get(category, category) + " (image candidate)"},
            })
    return result
