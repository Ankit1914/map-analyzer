"""Generate a DEMO map dataset (not real place data) for testing the pipeline."""
import json
import math
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "sample_data"
OUT.mkdir(exist_ok=True)

W, S, E, N = 77.570, 12.960, 77.610, 12.990  # Bangalore area, demo attributes
features = []
# road grid
for i in range(6):
    x = W + (E - W) * i / 5
    features.append({"type": "Feature", "properties": {"name": f"NS Road {i}", "highway": "residential"},
                     "geometry": {"type": "LineString", "coordinates": [[x, S], [x, N]]}})
for j in range(5):
    y = S + (N - S) * j / 4
    features.append({"type": "Feature", "properties": {"name": f"EW Road {j}", "highway": "primary" if j == 2 else "secondary"},
                     "geometry": {"type": "LineString", "coordinates": [[W, y], [E, y]]}})
# land-use blocks (one per cell, inset from the roads)
cats = ["residential", "residential", "commercial", "industrial", "residential", "green",
        "residential", "commercial", "industrial", "agricultural", "residential", "institutional",
        "green", "residential", "vacant", "residential", "commercial", "residential", "green", "residential"]
k = 0
for i in range(5):
    for j in range(4):
        x0 = W + (E - W) * i / 5 + 0.0008
        x1 = W + (E - W) * (i + 1) / 5 - 0.0008
        y0 = S + (N - S) * j / 4 + 0.0008
        y1 = S + (N - S) * (j + 1) / 4 - 0.0008
        cat = cats[k % len(cats)]
        k += 1
        features.append({"type": "Feature", "properties": {"landuse": cat, "name": f"{cat.title()} block {k}"},
                         "geometry": {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}})
# buildings
b = 0
for i in range(5):
    for j in range(4):
        cat = cats[(i * 4 + j) % len(cats)]
        if cat in ("residential", "commercial", "industrial", "institutional"):
            for n in range(4):
                cx = W + (E - W) * i / 5 + 0.001 + 0.0015 * n
                cy = S + (N - S) * j / 4 + 0.0015 + 0.002 * (n % 2)
                d = 0.0004
                b += 1
                features.append({"type": "Feature", "properties": {"building": "yes", "name": f"Building {b}"},
                                 "geometry": {"type": "Polygon", "coordinates": [[[cx, cy], [cx + d, cy], [cx + d, cy + d], [cx, cy + d], [cx, cy]]]}})
# water body
features.append({"type": "Feature", "properties": {"natural": "water", "name": "Demo lake"},
                 "geometry": {"type": "Polygon", "coordinates": [[[W + 0.001, S + 0.022], [W + 0.006, S + 0.022],
                                                                  [W + 0.006, S + 0.027], [W + 0.001, S + 0.027],
                                                                  [W + 0.001, S + 0.022]]]}})
# population points (reference dataset)
for i, pop in enumerate([4200, 7800, 5100, 900]):
    features.append({"type": "Feature", "properties": {"name": f"Ward {i+1}", "population": pop},
                     "geometry": {"type": "Point", "coordinates": [W + 0.004 + i * 0.01, S + 0.005 + (i % 2) * 0.012]}})

fc = {"type": "FeatureCollection", "name": "sample_city", "features": features}
(OUT / "sample_city.geojson").write_text(json.dumps(fc, indent=1))
(OUT / "sample_points.csv").write_text("name,lat,lon,population\nA,12.965,77.575,1200\nB,12.975,77.585,2300\nC,12.985,77.600,900\n")
print("wrote", len(features), "features to", OUT)
