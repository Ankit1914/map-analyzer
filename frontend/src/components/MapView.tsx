import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MlMap, Marker as MarkerType } from 'maplibre-gl'
const Marker = maplibregl.Marker
import * as turf from '@turf/turf'
import type { Area, Category, Layer } from '../lib/types'
import { COLORS, fmtArea, fmtNum } from '../lib/categories'
import { getToken } from '../lib/api'

export type MapMode =
  | 'select' | 'draw-polygon' | 'draw-rectangle' | 'draw-circle' | 'draw-line' | 'draw-point'
  | 'measure-distance' | 'measure-area' | 'edit'

const BASE_STYLE = {
  version: 8 as const,
  sources: {
    osm: {
      type: 'raster' as const, tileSize: 256, maxzoom: 19,
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      attribution: '© OpenStreetMap contributors',
    },
    satellite: {
      type: 'raster' as const, tileSize: 256, maxzoom: 19,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    terrain: {
      type: 'raster' as const, tileSize: 256, maxzoom: 17,
      tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
      attribution: 'Map data © OpenStreetMap, SRTM | Style © OpenTopoMap (CC-BY-SA)',
    },
  },
  layers: [
    { id: 'basemap-osm', type: 'raster' as const, source: 'osm' },
    { id: 'basemap-satellite', type: 'raster' as const, source: 'satellite', layout: { visibility: 'none' as const } },
    { id: 'basemap-terrain', type: 'raster' as const, source: 'terrain', layout: { visibility: 'none' as const } },
  ],
}

const BASEMAP_LAYERS: Record<string, string> = {
  street: 'basemap-osm',
  satellite: 'basemap-satellite',
  terrain: 'basemap-terrain',
}

interface Props {
  areas: Area[]
  layers: Layer[]
  selectedAreaId?: number | null
  onSelectArea?: (id: number | null) => void
  baseStyle?: 'street' | 'satellite' | 'terrain'
  showAreas?: boolean
  visibleCategories?: Category[]
  areaOpacity?: number
  mode?: MapMode
  editAreaId?: number | null
  onEditGeometry?: (areaId: number, geometry: any) => void
  onEditCommit?: () => void
  onDraw?: (geometry: any, kind: string) => void
  onCoords?: (lon: number, lat: number) => void
  focus?: [number, number] | [number, number, number] | null
  fitKey?: string | number
  className?: string
  interactive?: boolean
}

export function MapView({
  areas, layers, selectedAreaId, onSelectArea, baseStyle = 'street', showAreas = true,
  visibleCategories, areaOpacity = 0.45, mode = 'select', editAreaId, onEditGeometry, onEditCommit,
  onDraw, onCoords, focus, fitKey, className, interactive = true,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MlMap | null>(null)
  const [ready, setReady] = useState(false)
  const [styleVersion, setStyleVersion] = useState(0)
  const [points, setPoints] = useState<[number, number][]>([])
  const [cursor, setCursor] = useState<[number, number] | null>(null)
  const [rasterUrls, setRasterUrls] = useState<Record<number, string>>({})
  const vertexMarkers = useRef<MarkerType[]>([])
  const modeRef = useRef(mode)
  const pointsRef = useRef<[number, number][]>([])
  const drawRef = useRef(onDraw)
  modeRef.current = mode
  pointsRef.current = points
  drawRef.current = onDraw

  const filteredAreas = useMemo(() => areas.filter(a => !visibleCategories || visibleCategories.includes(a.category)), [areas, visibleCategories])

  // ---------------------------------------------------------------- init map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: BASE_STYLE as any,
      center: areas[0]?.centroid_lon && areas[0]?.centroid_lat ? [areas[0].centroid_lon!, areas[0].centroid_lat!] : [78.0, 21.0],
      zoom: areas.length ? 12 : 3.4,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')
    map.addControl(new maplibregl.FullscreenControl(), 'top-right')
    map.on('load', () => { setReady(true); setStyleVersion(v => v + 1) })
    map.on('mousemove', (e) => onCoords?.(e.lngLat.lng, e.lngLat.lat))
    mapRef.current = map
    if (import.meta.env.DEV) (window as any).__maMap = map
    setReady(false)
    return () => { map.remove(); mapRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    Object.entries(BASEMAP_LAYERS).forEach(([key, layerId]) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', key === baseStyle ? 'visible' : 'none')
      }
    })
  }, [baseStyle, ready])

  // ---------------------------------------------------------------- raster images (auth-protected)
  useEffect(() => {
    let cancelled = false
    const urls: Record<number, string> = {}
    const token = getToken()
    const raster = layers.filter(l => l.kind === 'raster')
    Promise.all(raster.map(async (l) => {
      try {
        const res = await fetch(`/api/layers/${l.id}/image`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
        if (!res.ok) return
        const blob = await res.blob()
        urls[l.id] = URL.createObjectURL(blob)
      } catch { /* no image */ }
    })).then(() => {
      if (!cancelled) setRasterUrls(urls)
    })
    return () => {
      cancelled = true
      Object.values(urls).forEach(u => URL.revokeObjectURL(u))
    }
  }, [layers])

  // ---------------------------------------------------------------- data layers
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const sourceIds: string[] = []
    let cancelled = false
    let attempts = 0
    const addSourceAndLayers = () => {
      // Areas
      const fc: any = {
        type: 'FeatureCollection',
        features: filteredAreas.map(a => ({
          type: 'Feature',
          geometry: a.geometry,
          properties: { id: a.id, category: a.category, name: a.name, area_code: a.area_code, confidence: a.confidence },
        })),
      }
      const areaSource = map.getSource('ma-areas') as maplibregl.GeoJSONSource | undefined
      if (areaSource) areaSource.setData(fc)
      else {
        map.addSource('ma-areas', { type: 'geojson', data: fc }); sourceIds.push('areas')
        const matchExpr: any[] = ['match', ['get', 'category']]
        ;(Object.keys(COLORS) as Category[]).forEach(c => { matchExpr.push(c, COLORS[c]) })
        matchExpr.push('#64748b')
        map.addLayer({
          id: 'ma-areas-fill', type: 'fill', source: 'ma-areas',
          filter: ['!=', ['get', 'category'], 'unclassified'],
          paint: { 'fill-color': matchExpr as any, 'fill-opacity': areaOpacity },
        })
        map.addLayer({
          id: 'ma-areas-unclassified', type: 'fill', source: 'ma-areas',
          filter: ['==', ['get', 'category'], 'unclassified'],
          paint: { 'fill-color': '#64748b', 'fill-opacity': Math.min(0.25, areaOpacity) },
        })
        map.addLayer({
          id: 'ma-areas-line', type: 'line', source: 'ma-areas',
          paint: { 'line-color': '#f8fafc', 'line-width': 0.8, 'line-opacity': 0.65 },
        })
        map.addLayer({
          id: 'ma-areas-selected', type: 'line', source: 'ma-areas',
          filter: ['==', ['get', 'id'], -1],
          paint: { 'line-color': '#22d3ee', 'line-width': 3 },
        })
        map.on('click', 'ma-areas-fill', (e) => {
          const f = e.features?.[0]
          if (f) onSelectArea?.(Number(f.properties?.id))
        })
        map.on('click', 'ma-areas-unclassified', (e) => {
          const f = e.features?.[0]
          if (f) onSelectArea?.(Number(f.properties?.id))
        })
        map.on('mouseenter', 'ma-areas-fill', () => { map.getCanvas().style.cursor = 'pointer' })
        map.on('mouseleave', 'ma-areas-fill', () => { map.getCanvas().style.cursor = '' })
      }
      map.setLayoutProperty('ma-areas-fill', 'visibility', showAreas ? 'visible' : 'none')
      map.setLayoutProperty('ma-areas-unclassified', 'visibility', showAreas ? 'visible' : 'none')
      map.setLayoutProperty('ma-areas-line', 'visibility', showAreas ? 'visible' : 'none')
      map.setPaintProperty('ma-areas-fill', 'fill-opacity', areaOpacity)
      map.setFilter('ma-areas-selected', ['==', ['get', 'id'], selectedAreaId ?? -1])

      // Uploaded vector layers
      layers.filter(l => l.kind === 'vector' && l.visible).forEach((layer) => {
        const sid = `layer-${layer.id}`
        const data = layer.data ?? { type: 'FeatureCollection', features: [] }
        const src = map.getSource(sid) as maplibregl.GeoJSONSource | undefined
        if (src) src.setData(data as any)
        else {
          map.addSource(sid, { type: 'geojson', data: data as any })
          const gt = layer.geom_type
          const color = layer.color || '#94a3b8'
          if (gt.includes('Polygon')) {
            map.addLayer({ id: `${sid}-fill`, type: 'fill', source: sid, paint: { 'fill-color': color, 'fill-opacity': 0.08 } })
            map.addLayer({ id: `${sid}-line`, type: 'line', source: sid, paint: { 'line-color': color, 'line-width': 0.7, 'line-opacity': 0.6 } })
          } else if (gt.includes('Line')) {
            map.addLayer({ id: `${sid}-line`, type: 'line', source: sid, paint: { 'line-color': color, 'line-width': 1.2, 'line-opacity': 0.8 } })
          } else {
            map.addLayer({ id: `${sid}-point`, type: 'circle', source: sid, paint: { 'circle-radius': 3.5, 'circle-color': color, 'circle-opacity': 0.9 } })
          }
        }
      })
      // Raster overlays
      layers.filter(l => l.kind === 'raster' && l.visible && rasterUrls[l.id]).forEach((layer) => {
        const sid = `raster-${layer.id}`
        if (map.getSource(sid)) return
        const bbox = layer.meta?.bbox as number[] | undefined
        if (!bbox) return
        map.addSource(sid, {
          type: 'image',
          url: rasterUrls[layer.id],
          coordinates: [[bbox[0], bbox[3]], [bbox[2], bbox[3]], [bbox[2], bbox[1]], [bbox[0], bbox[1]]],
        })
        map.addLayer({ id: sid, type: 'raster', source: sid, paint: { 'raster-opacity': 0.85 } }, 'ma-areas-fill')
      })
    }
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      if (cancelled || attempts >= 24) return
      attempts += 1
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = setTimeout(attempt, 500)
      map.once('idle', attempt)
    }
    const attempt = () => {
      if (cancelled) return
      try { addSourceAndLayers() } catch (err) {
        if (attempts >= 24) console.error('map layer error', err)
        else schedule()
      }
    }
    attempt()
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer)
      // Sources are kept between renders; stale layer sources are removed when hidden
      layers.filter(l => l.kind === 'vector' && !l.visible).forEach(layer => {
        [`layer-${layer.id}-fill`, `layer-${layer.id}-line`, `layer-${layer.id}-point`].forEach(id => {
          if (map.getLayer(id)) map.removeLayer(id)
        })
        if (map.getSource(`layer-${layer.id}`)) map.removeSource(`layer-${layer.id}`)
      })
    }
  }, [ready, styleVersion, filteredAreas, layers, selectedAreaId, showAreas, areaOpacity, rasterUrls, onSelectArea])

  // ---------------------------------------------------------------- fit bounds
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (focus) {
      map.flyTo({ center: [focus[0], focus[1]], zoom: focus[2] ?? 14, duration: 900 })
      return
    }
    if (!fitKey) return
    const coords: [number, number][] = []
    areas.forEach(a => {
      try { turf.coordAll(a.geometry as any).forEach(c => coords.push(c as [number, number])) } catch { /* skip */ }
    })
    if (!coords.length) return
    const [minX, minY, maxX, maxY] = coords.reduce((acc, c) => [Math.min(acc[0], c[0]), Math.min(acc[1], c[1]), Math.max(acc[2], c[0]), Math.max(acc[3], c[1])], [180, 90, -180, -90])
    map.fitBounds([[minX, minY], [maxX, maxY]], { padding: 60, duration: 800, maxZoom: 16 })
  }, [fitKey, focus, ready, areas])

  // ---------------------------------------------------------------- draw & measure interactions
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    setPoints([])
    const onClick = (e: maplibregl.MapMouseEvent) => {
      if (mode === 'select' || mode === 'edit') return
      const p: [number, number] = [e.lngLat.lng, e.lngLat.lat]
      if (mode === 'draw-point') {
        onDraw?.({ type: 'Point', coordinates: p }, 'point')
        return
      }
      const next = [...pointsRef.current, p]
      if (mode === 'draw-rectangle' && next.length === 2) {
        const [a, b] = next
        onDraw?.({ type: 'Polygon', coordinates: [[[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]] }, 'rectangle')
        setPoints([])
        return
      }
      if (mode === 'draw-circle' && next.length === 2) {
        const [a, b] = next
        const dist = turf.distance(turf.point(a), turf.point(b), { units: 'kilometers' })
        onDraw?.(turf.circle(a, dist, { steps: 64, units: 'kilometers' }).geometry, 'circle')
        setPoints([])
        return
      }
      setPoints(next)
    }
    const onDblClick = (e: maplibregl.MapMouseEvent) => {
      if (!['draw-polygon', 'draw-line', 'measure-distance', 'measure-area'].includes(mode)) return
      e.preventDefault()
      const pts = pointsRef.current
      if (mode === 'draw-polygon' && pts.length >= 3) {
        const ring = [...pts, pts[0]]
        onDraw?.({ type: 'Polygon', coordinates: [ring.map(p => [p[0], p[1]])] }, 'polygon')
        setPoints([])
      } else if (mode === 'draw-line' && pts.length >= 2) {
        onDraw?.({ type: 'LineString', coordinates: pts.map(p => [p[0], p[1]]) }, 'line')
        setPoints([])
      } else if (mode.startsWith('measure') && pts.length >= 2) {
        setPoints(pts)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPoints([])
      if (e.key === 'Enter') {
        const pts = pointsRef.current
        if (mode === 'draw-polygon' && pts.length >= 3) {
          onDraw?.({ type: 'Polygon', coordinates: [[...pts, pts[0]].map(p => [p[0], p[1]])] }, 'polygon')
          setPoints([])
        } else if (mode === 'draw-line' && pts.length >= 2) {
          onDraw?.({ type: 'LineString', coordinates: pts.map(p => [p[0], p[1]]) }, 'line')
          setPoints([])
        }
      }
    }
    map.on('click', onClick)
    map.on('dblclick', onDblClick)
    window.addEventListener('keydown', onKey)
    map.getCanvas().style.cursor = mode === 'select' ? '' : 'crosshair'
    return () => {
      map.off('click', onClick)
      map.off('dblclick', onDblClick)
      window.removeEventListener('keydown', onKey)
      map.getCanvas().style.cursor = ''
    }
  }, [mode, ready, onDraw])

  // configured later

  // ---------------------------------------------------------------- draw preview
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const preview: any = {
      type: 'FeatureCollection',
      features: points.length ? (points.length >= 2
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } }]
        : [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: points[0] } }])
        : [],
    }
    if (map.getSource('ma-draw')) (map.getSource('ma-draw') as maplibregl.GeoJSONSource).setData(preview)
    else {
      map.addSource('ma-draw', { type: 'geojson', data: preview })
      map.addLayer({ id: 'ma-draw-line', type: 'line', source: 'ma-draw', paint: { 'line-color': '#22d3ee', 'line-width': 2, 'line-dasharray': [2, 1] } })
      map.addLayer({ id: 'ma-draw-point', type: 'circle', source: 'ma-draw', paint: { 'circle-radius': 4, 'circle-color': '#22d3ee' } })
    }
  }, [points, ready, styleVersion])

  // ---------------------------------------------------------------- vertex editing
  useEffect(() => {
    const map = mapRef.current
    vertexMarkers.current.forEach(m => m.remove())
    vertexMarkers.current = []
    if (!map || !ready || mode !== 'edit' || !editAreaId) return
    const area = areas.find(a => a.id === editAreaId)
    if (!area) return
    if (area.geometry.type !== 'Polygon' && area.geometry.type !== 'MultiPolygon') return
    const ring: number[][] = area.geometry.type === 'Polygon'
      ? (area.geometry.coordinates as any)[0]
      : (area.geometry.coordinates as any)[0][0]
    const commit = (coords: number[][]) => {
      const geometry: any = area.geometry.type === 'Polygon'
        ? { type: 'Polygon', coordinates: [coords] }
        : { type: 'MultiPolygon', coordinates: [[coords]] }
      onEditGeometry?.(area.id, geometry)
    }
    const markers: MarkerType[] = []
    ring.slice(0, -1).forEach((coord, idx) => {
      const el = document.createElement('div')
      el.className = 'vertex-handle'
      const marker = new Marker({ element: el, draggable: true }).setLngLat(coord as [number, number]).addTo(map)
      marker.on('dragend', () => {
        const ll = marker.getLngLat()
        const next = ring.map(c => [...c])
        next[idx] = [ll.lng, ll.lat]
        if (idx === 0) next[next.length - 1] = [ll.lng, ll.lat]
        ring.splice(0, ring.length, ...next)
        commit(next)
        onEditCommit?.()
      })
      markers.push(marker)
    })
    vertexMarkers.current = markers
    return () => { markers.forEach(m => m.remove()) }
  }, [mode, editAreaId, ready, areas, onEditGeometry, onEditCommit])

  const measurement = useMemo(() => {
    if (points.length < 2) return null
    if (mode === 'measure-distance') {
      const line = turf.lineString(points)
      const km = turf.length(line, { units: 'kilometers' })
      return `${km < 1 ? `${(km * 1000).toFixed(0)} m` : `${km.toFixed(2)} km`}`
    }
    if (mode === 'measure-area' && points.length >= 3) {
      const poly = turf.polygon([[...points, points[0]]])
      const sqm = turf.area(poly)
      return fmtArea(sqm)
    }
    return null
  }, [points, mode])

  return (
    <div className={`relative w-full h-full ${className ?? ''}`}>
      <div ref={containerRef} className="absolute inset-0 h-full w-full rounded-[14px] overflow-hidden" />
      {measurement && (
        <div className="absolute left-3 top-3 z-10 panel-2 px-3 py-2 text-xs font-medium shadow-lg">
          Measured: <span className="text-cyan-400">{measurement}</span>
          <span className="muted ml-2">double-click to finish, Esc to clear</span>
        </div>
      )}
      {['draw-polygon', 'draw-line', 'draw-rectangle', 'draw-circle'].includes(mode) && (
        <div className="absolute left-3 top-3 z-10 panel-2 px-3 py-2 text-xs shadow-lg max-w-[300px]">
          {mode === 'draw-polygon' && 'Click to add vertices. Double-click or press Enter to finish.'}
          {mode === 'draw-line' && 'Click to add line points. Double-click or press Enter to finish.'}
          {mode === 'draw-rectangle' && 'Click one corner, then the opposite corner.'}
          {mode === 'draw-circle' && 'Click the centre, then a point on the edge.'}
        </div>
      )}
      {points.length > 0 && (
        <button className="btn btn-primary absolute left-3 bottom-16 z-10 text-xs" onClick={() => setPoints([])}>Cancel drawing</button>
      )}
    </div>
  )
}

export function areaHoverSummary(area: Area) {
  return `${area.area_code} · ${fmtArea(area.area_sqm)} · ${area.stats.building_count ?? 0} buildings · ${fmtNum((area.confidence ?? 0) * 100)}% confidence`
}
