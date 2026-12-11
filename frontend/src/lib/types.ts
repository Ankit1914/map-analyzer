export type Category =
  | 'residential' | 'industrial' | 'commercial' | 'agricultural' | 'green'
  | 'institutional' | 'water' | 'vacant' | 'mixed' | 'road' | 'building' | 'unclassified'

export interface User {
  id: number
  email: string
  name: string
  role: 'admin' | 'analyst' | 'viewer'
  theme: 'dark' | 'light'
  projects_owned?: number
  projects_shared?: number
  created_at?: string
}

export interface Project {
  id: number
  name: string
  description: string
  archived: boolean
  is_private: boolean
  bbox: number[] | null
  center: number[] | null
  settings: Record<string, any>
  area_count?: number
  layer_count?: number
  total_area_sqm?: number
  role?: string
  classification_confidence?: number
  created_at: string
  updated_at: string
}

export interface AreaStats {
  residential_pct?: number
  industrial_pct?: number
  commercial_pct?: number
  agricultural_pct?: number
  green_pct?: number
  institutional_pct?: number
  water_pct?: number
  vacant_pct?: number
  road_coverage_pct?: number
  road_length_m?: number
  building_count?: number
  building_footprint_sqm?: number
  building_density_per_ha?: number
  population?: number | null
  area_hectares?: number
  area_acres?: number
  [key: string]: any
}

export interface Area {
  id: number
  project_id: number
  area_code: string
  name: string
  category: Category
  geometry: GeoJSON.Geometry
  area_sqm: number
  area_hectares: number
  area_acres: number
  centroid_lat: number | null
  centroid_lon: number | null
  stats: AreaStats
  confidence: number
  source: string
  method: string
  notes: string
  updated_at?: string
}

export interface Layer {
  id: number
  project_id: number
  name: string
  kind: 'vector' | 'raster'
  geom_type: string
  feature_count: number
  crs: string
  source: string
  visible: boolean
  color: string
  meta: Record<string, any>
  data?: GeoJSON.FeatureCollection
}

export interface Run {
  id: number
  project_id: number
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  stage: string
  message: string
  error: string
  result: Record<string, any>
  params: Record<string, any>
  started_at: string
  finished_at: string | null
}

export interface UploadRecord {
  id: number
  original_name: string
  size: number
  format: string
  status: string
  crs: string
  layer_count: number
  error: string
  meta: Record<string, any>
  created_at: string
}

export interface Analytics {
  totals: {
    area_sqm: number
    area_hectares: number
    area_acres: number
    area_km2: number
    sections: number
    buildings: number
    population: number | null
    avg_building_density_per_ha: number
    road_length_m: number
    road_density_km_per_km2: number
    intersections: number
  }
  by_category: Record<string, { area_sqm: number; hectares: number; percentage: number; count: number; label: string; color: string }>
  distribution: { label: string; value: number; percentage: number; color: string; category: Category }[]
  sections: {
    id: number; area_code: string; name: string; category: Category; area_hectares: number; area_sqm: number
    building_count: number; building_density_per_ha: number; road_coverage_pct: number; confidence: number
  }[]
  road_stats: {
    total_length_m?: number
    density_km_per_km2?: number
    intersections?: number
    hierarchy?: Record<string, number>
    connectivity?: { components: number; largest_component_share: number }
  }
  recommendations?: { suggestions: { type: string; severity: string; title: string; detail: string }[]; disclaimer: string }
  project?: { id: number; name: string; bbox: number[] | null; center: number[] | null }
  data_quality?: { method?: string; overall_confidence?: number; notes?: string[] }
}

export interface Version {
  id: number
  label: string
  created_at: string
  area_count: number
}

export interface CompareResult {
  labels: string[]
  project_ids: number[]
  land_use: Record<string, any>[]
  metrics: Record<string, { values: number[]; diff: number }>
}
