"""Land-use classification from real attributes only. No guessing without evidence."""
from __future__ import annotations

from typing import Any

CATEGORY_COLORS = {
    "residential": "#fb7185",
    "industrial": "#a78bfa",
    "commercial": "#fbbf24",
    "agricultural": "#84cc16",
    "green": "#22c55e",
    "institutional": "#38bdf8",
    "water": "#2563eb",
    "vacant": "#94a3b8",
    "mixed": "#f97316",
    "road": "#f8fafc",
    "building": "#e2e8f0",
    "unclassified": "#64748b",
}

CATEGORY_LABELS = {
    "residential": "Residential",
    "industrial": "Industrial",
    "commercial": "Commercial",
    "agricultural": "Agricultural",
    "green": "Green space",
    "institutional": "Institutional",
    "water": "Water body",
    "vacant": "Vacant land",
    "mixed": "Mixed use",
    "road": "Road",
    "building": "Building",
    "unclassified": "Unclassified",
}

LANDUSE_MAP = {
    "residential": "residential",
    "industrial": "industrial",
    "commercial": "commercial",
    "retail": "commercial",
    "farmland": "agricultural",
    "farm": "agricultural",
    "meadow": "agricultural",
    "orchard": "agricultural",
    "vineyard": "agricultural",
    "forest": "green",
    "grass": "green",
    "park": "green",
    "recreation_ground": "green",
    "village_green": "green",
    "cemetery": "green",
    "greenfield": "vacant",
    "brownfield": "vacant",
    "vacant": "vacant",
    "construction": "vacant",
    "quarry": "industrial",
    "landfill": "industrial",
    "military": "institutional",
    "religious": "institutional",
    "education": "institutional",
    "institutional": "institutional",
    "mixed": "mixed",
}

BUILDING_MAP = {
    "residential": "residential",
    "house": "residential",
    "apartments": "residential",
    "detached": "residential",
    "terrace": "residential",
    "dormitory": "residential",
    "garage": "building",
    "garages": "building",
    "shed": "building",
    "hut": "residential",
    "industrial": "industrial",
    "warehouse": "industrial",
    "factory": "industrial",
    "commercial": "commercial",
    "retail": "commercial",
    "office": "commercial",
    "hotel": "commercial",
    "supermarket": "commercial",
    "mall": "commercial",
    "school": "institutional",
    "university": "institutional",
    "college": "institutional",
    "hospital": "institutional",
    "government": "institutional",
    "public": "institutional",
    "civic": "institutional",
    "church": "institutional",
    "mosque": "institutional",
    "temple": "institutional",
    "train_station": "institutional",
    "yes": "building",
}

AMENITY_MAP = {
    "school": "institutional", "university": "institutional", "college": "institutional",
    "hospital": "institutional", "clinic": "institutional", "townhall": "institutional",
    "courthouse": "institutional", "police": "institutional", "fire_station": "institutional",
    "place_of_worship": "institutional", "library": "institutional", "community_centre": "institutional",
    "marketplace": "commercial", "bank": "commercial", "fuel": "commercial", "restaurant": "commercial",
    "parking": "commercial", "bus_station": "institutional", "wastewater_plant": "industrial",
}

WATER_VALUES = {"water", "lake", "pond", "reservoir", "river", "stream", "canal", "wetland", "bay", "sea", "ocean"}


def _lower(props: dict) -> dict[str, str]:
    return {str(k).strip().lower(): str(v).strip() for k, v in props.items() if v not in (None, "")}


def classify_props(props: dict[str, Any]) -> tuple[str | None, float, str]:
    """Return (category, confidence, evidence) from feature attributes."""
    p = _lower(props)
    for key in ("landuse", "land_use", "landusecode", "lu_code", "usage", "use", "type", "category", "class",
                "zone", "zoning", "area_type", "featureclass"):
        if key in p:
            val = p[key].lower().replace(" ", "_")
            if val in LANDUSE_MAP:
                return LANDUSE_MAP[val], 0.95, f"{key}={val}"
    for key in ("building", "building_type", "buildingtype"):
        if key in p:
            val = p[key].lower().replace(" ", "_")
            if val in ("no", "false", "0"):
                continue
            return BUILDING_MAP.get(val, "building"), 0.9 if val != "yes" else 0.7, f"{key}={val}"
    if p.get("highway") or p.get("road") or p.get("road_type") or p.get("highwaytype"):
        val = p.get("highway") or p.get("road_type") or p.get("road") or p.get("highway type") or "yes"
        if str(val).lower() not in ("no", "false", "0", "none"):
            return "road", 0.95, f"highway={val}"
    if p.get("natural") in WATER_VALUES or p.get("water") or p.get("waterway"):
        return "water", 0.95, f"natural/water={p.get('natural') or p.get('water') or p.get('waterway')}"
    if p.get("leisure") in ("park", "garden", "playground", "nature_reserve", "golf_course", "pitch"):
        return "green", 0.9, f"leisure={p['leisure']}"
    if p.get("amenity") in AMENITY_MAP:
        return AMENITY_MAP[p["amenity"]], 0.85, f"amenity={p['amenity']}"
    if p.get("office") or p.get("shop"):
        return "commercial", 0.85, f"office/shop={p.get('office') or p.get('shop')}"
    if p.get("place") in ("city", "town", "village", "suburb", "neighbourhood"):
        return None, 0.4, f"place={p['place']} (settlement label, not a land use)"
    return None, 0.0, ""


def is_landuse(category: str | None) -> bool:
    return category in {"residential", "industrial", "commercial", "agricultural", "green",
                        "institutional", "water", "vacant", "mixed"}


def category_color(category: str) -> str:
    return CATEGORY_COLORS.get(category, CATEGORY_COLORS["unclassified"])
