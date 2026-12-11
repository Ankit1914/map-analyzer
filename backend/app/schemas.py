from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field


class RegisterIn(BaseModel):
    email: EmailStr
    name: str = ""
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class ProfileIn(BaseModel):
    name: str | None = None
    theme: Literal["dark", "light"] | None = None


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    token: str
    password: str = Field(min_length=8, max_length=128)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class ProjectUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    archived: bool | None = None
    is_private: bool | None = None
    bbox: list[float] | None = None
    center: list[float] | None = None
    settings: dict | None = None


class MemberIn(BaseModel):
    email: EmailStr
    role: Literal["editor", "viewer"] = "viewer"


class AnalyzeParams(BaseModel):
    fetch_osm: bool = True
    road_buffer_m: float = 12.0
    min_area_sqm: float = 400.0
    grid_size: int = 4
    include_image_analysis: bool = True
    image_bbox: list[float] | None = None  # [w,s,e,n] georeference for raster uploads
    image_layer_id: int | None = None
    notes: str = ""


class AreaUpdate(BaseModel):
    name: str | None = None
    category: str | None = None
    notes: str | None = None
    geometry: dict | None = None
    stats: dict | None = None
    confidence: float | None = None


class GeometryIn(BaseModel):
    geometry: dict


class MergeIn(BaseModel):
    area_ids: list[int] = Field(min_length=2)
    name: str | None = None
    category: str | None = None


class SplitIn(BaseModel):
    geometry: dict  # cut line (LineString) or two polygons


class CompareIn(BaseModel):
    project_ids: list[int] = Field(min_length=2, max_length=6)


class SearchQuery(BaseModel):
    q: str = ""
    category: str | None = None
    lat: float | None = None
    lon: float | None = None
    radius_km: float = 5.0


class LayerUpdate(BaseModel):
    name: str | None = None
    visible: bool | None = None
    color: str | None = None


class GeorefIn(BaseModel):
    bbox: list[float]
    layer_id: int


class VersionRestore(BaseModel):
    version_id: int


class ManualAreaIn(BaseModel):
    geometry: dict
    name: str = ""
    category: str = "unclassified"
    notes: str = ""


class ExportBody(BaseModel):
    format: Literal["geojson", "kml", "csv", "xlsx", "shp", "pdf", "gpkg"]
    area_ids: list[int] | None = None
    layer_ids: list[int] | None = None
    include_layers: bool = True
    title: str = "Map Analyzer report"


class ApiMessage(BaseModel):
    detail: str
    extra: dict[str, Any] | None = None
