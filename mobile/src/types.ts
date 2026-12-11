export interface Project {
  id: number
  name: string
  description: string
  area_count?: number
  layer_count?: number
  total_area_sqm?: number
  bbox: number[] | null
  center: number[] | null
  updated_at: string
}

export interface Area {
  id: number
  area_code: string
  name: string
  category: string
  area_sqm: number
  centroid_lat: number | null
  centroid_lon: number | null
  confidence: number
  geometry: any
  stats: Record<string, any>
}

export interface Run {
  id: number
  status: string
  progress: number
  stage: string
  message: string
  error: string
}
