import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Play, Pencil, Save, Download, UploadCloud, Undo2, Redo2, MousePointer2, Pentagon, Square,
  Circle, Minus, MapPin, Ruler, AreaChart, Search, Layers3, Eye, EyeOff, Trash2, Plus,
  ChevronLeft, ChevronRight, X, Sliders, Crosshair, Loader2, AlertTriangle, RefreshCw,
} from 'lucide-react'
import { MapView, type MapMode } from '../components/MapView'
import { AreaPanel } from '../components/AreaPanel'
import { ExportModal } from '../components/ExportModal'
import { Modal, Spinner, Field } from '../components/ui'
import { api, getToken } from '../lib/api'
import type { Analytics, Area, Category, Layer, Project, Run } from '../lib/types'
import { CATEGORIES, categoryColor, categoryLabel, fmtArea, fmtNum, timeAgo } from '../lib/categories'
import { useAuth } from '../context/AuthContext'

type HistoryEntry =
  | { type: 'update'; areaId: number; before: any; after: any }
  | { type: 'delete'; area: Area }
  | { type: 'create'; areaId: number }

const TOOLS: { mode: MapMode; icon: any; label: string }[] = [
  { mode: 'select', icon: MousePointer2, label: 'Select' },
  { mode: 'draw-polygon', icon: Pentagon, label: 'Polygon' },
  { mode: 'draw-rectangle', icon: Square, label: 'Rectangle' },
  { mode: 'draw-circle', icon: Circle, label: 'Circle' },
  { mode: 'draw-line', icon: Minus, label: 'Line' },
  { mode: 'draw-point', icon: MapPin, label: 'Point' },
  { mode: 'measure-distance', icon: Ruler, label: 'Distance' },
  { mode: 'measure-area', icon: AreaChart, label: 'Area' },
]

export function Workspace({ projectIdProp, initialTab = 'tools' }: { projectIdProp?: number; initialTab?: 'tools' | 'layers' }) {
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const projectId = projectIdProp ?? (params.projectId ? Number(params.projectId) : null)

  const [project, setProject] = useState<Project | null>(null)
  const [areas, setAreas] = useState<Area[]>([])
  const [layers, setLayers] = useState<Layer[]>([])
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [mode, setMode] = useState<MapMode>('select')
  const [editAreaId, setEditAreaId] = useState<number | null>(null)
  const [baseStyle, setBaseStyle] = useState<'street' | 'satellite' | 'terrain'>('street')
  const [showAreas, setShowAreas] = useState(true)
  const [areaOpacity, setAreaOpacity] = useState(0.45)
  const [visibleCats, setVisibleCats] = useState<Category[]>(CATEGORIES)
  const [tab, setTab] = useState<'tools' | 'layers'>(initialTab)
  const [leftOpen, setLeftOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1024)
  const [rightOpen, setRightOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1280)
  const [focus, setFocus] = useState<[number, number, number] | null>(null)
  const [fitKey, setFitKey] = useState(1)
  const [cursor, setCursor] = useState<[number, number] | null>(null)

  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<Area[]>([])

  const [analyzeOpen, setAnalyzeOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [splitPending, setSplitPending] = useState(false)
  const [georefLayer, setGeorefLayer] = useState<Layer | null>(null)
  const [analyzeParams, setAnalyzeParams] = useState({ fetch_osm: true, road_buffer_m: 12, min_area_sqm: 400, grid_size: 4, include_image_analysis: true, notes: '' })
  const [run, setRun] = useState<Run | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [redo, setRedo] = useState<HistoryEntry[]>([])
  const historyRef = useRef<HistoryEntry[]>([])
  const redoRef = useRef<HistoryEntry[]>([])
  historyRef.current = history
  redoRef.current = redo

  const selected = useMemo(() => areas.find(a => a.id === selectedId) ?? null, [areas, selectedId])

  const loadAll = useCallback(async (pid: number) => {
    try {
      setError('')
      const [p, areaData, layerData, stats] = await Promise.all([
        api.project(pid),
        api.areas(pid, { limit: 5000 }),
        api.layers(pid, true),
        api.analytics(pid),
      ])
      setProject(p)
      setAreas(areaData.areas)
      setLayers(layerData)
      setAnalytics(stats)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (projectId) { setLoading(true); loadAll(projectId); return }
    api.projects().then(list => {
      const first = list.find(p => !p.archived)
      if (first) navigate(`/projects/${first.id}`, { replace: true })
      else setLoading(false)
    }).catch(err => { setError(err.message); setLoading(false) })
  }, [projectId, loadAll, navigate])

  const refreshAreas = async () => {
    if (!projectId) return
    const [areaData, stats] = await Promise.all([api.areas(projectId, { limit: 5000 }), api.analytics(projectId)])
    setAreas(areaData.areas)
    setAnalytics(stats)
  }

  const startAnalysis = async () => {
    if (!projectId) return
    setSubmitting(true); setError('')
    try {
      const created = await api.analyze(projectId, analyzeParams)
      setRun(created)
      setAnalyzeOpen(false)
      setNotice('Analysis started. You can keep working; progress is shown in the left panel.')
    } catch (err: any) {
      setError(err.message)
    } finally { setSubmitting(false) }
  }

  // Real-time run progress over WebSocket with polling fallback.
  useEffect(() => {
    if (!run || !projectId || ['done', 'error', 'cancelled'].includes(run.status)) return
    let stopped = false
    let pollTimer: any
    const token = getToken()
    let ws: WebSocket | null = null
    const apply = (r: Run) => {
      setRun(r)
      if (['done', 'error', 'cancelled'].includes(r.status)) {
        stopped = true
        if (ws) ws.close()
        clearInterval(pollTimer)
        loadAll(projectId)
        if (r.status === 'done') setNotice(r.message || 'Analysis complete')
        if (r.status === 'error') setError(r.error || 'Analysis failed')
      }
    }
    const poll = () => api.run(run.id).then(apply).catch(() => undefined)
    try {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/api/ws?token=${encodeURIComponent(token || '')}&project_id=${projectId}`)
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data)
          if (data.type === 'run_update' && data.runs?.[0]?.id === run.id) apply(data.runs[0])
        } catch { /* ignore */ }
      }
      ws.onerror = () => { if (!pollTimer) pollTimer = setInterval(poll, 2000) }
    } catch {
      pollTimer = setInterval(poll, 2000)
    }
    pollTimer = pollTimer || setInterval(poll, 2500)
    return () => { stopped = true; if (ws) ws.close(); clearInterval(pollTimer) }
  }, [run?.id, run?.status, projectId, loadAll])

  const pushHistory = (entry: HistoryEntry) => {
    setHistory(h => [...h.slice(-60), entry])
    setRedo([])
  }

  const handleAreaSave = async (data: { name?: string; category?: Category; notes?: string }) => {
    if (!selected) return
    const before = { name: selected.name, category: selected.category, notes: selected.notes }
    const updated = await api.updateArea(selected.id, data)
    setAreas(prev => prev.map(a => (a.id === updated.id ? updated : a)))
    pushHistory({ type: 'update', areaId: selected.id, before, after: data })
    refreshAreas()
  }

  const handleGeometryEdit = async (areaId: number, geometry: any) => {
    const current = areas.find(a => a.id === areaId)
    if (!current) return
    const before = { geometry: current.geometry, area_sqm: current.area_sqm }
    const updated = await api.updateArea(areaId, { geometry })
    setAreas(prev => prev.map(a => (a.id === areaId ? updated : a)))
    if (historyRef.current[historyRef.current.length - 1]?.type !== 'update') {
      pushHistory({ type: 'update', areaId, before, after: { geometry } })
    } else {
      setHistory(h => {
        const copy = [...h]
        const last = copy[copy.length - 1]
        if (last.type === 'update' && last.areaId === areaId) {
          copy[copy.length - 1] = { ...last, after: { geometry } }
        }
        return copy
      })
    }
  }

  const undoAction = async () => {
    const entry = historyRef.current[historyRef.current.length - 1]
    if (!entry || !projectId) return
    try {
      if (entry.type === 'update') {
        await api.updateArea(entry.areaId, entry.before)
      } else if (entry.type === 'delete') {
        await api.createArea(projectId, { geometry: entry.area.geometry, name: entry.area.name, category: entry.area.category, notes: entry.area.notes })
      } else if (entry.type === 'create') {
        await api.deleteArea(entry.areaId)
      }
      setHistory(h => h.slice(0, -1))
      setRedo(r => [...r, entry])
      await refreshAreas()
      setEditAreaId(null)
    } catch (err: any) { setError(err.message) }
  }

  const redoAction = async () => {
    const entry = redoRef.current[redoRef.current.length - 1]
    if (!entry) return
    try {
      if (entry.type === 'update') {
        await api.updateArea(entry.areaId, entry.after)
      } else if (entry.type === 'delete') {
        await api.deleteArea(entry.area.id)
      }
      setRedo(r => r.slice(0, -1))
      setHistory(h => [...h, entry])
      await refreshAreas()
    } catch (err: any) { setError(err.message) }
  }

  const handleDeleteArea = async () => {
    if (!selected) return
    if (!confirm(`Delete ${selected.area_code}? You can undo this action.`)) return
    const snapshot = selected
    await api.deleteArea(selected.id)
    pushHistory({ type: 'delete', area: snapshot })
    setSelectedId(null)
    await refreshAreas()
  }

  const handleDraw = async (geometry: any, kind: string) => {
    if (!projectId) return
    if (splitPending && selected && kind === 'line') {
      try {
        const res = await api.splitArea(selected.id, geometry)
        setSplitPending(false)
        setMode('select')
        setNotice(`Split into ${res.areas.length} sections`)
        await refreshAreas()
        setSelectedId(res.areas[0]?.id ?? null)
      } catch (err: any) { setError(err.message) }
      return
    }
    if (kind === 'polygon' || kind === 'rectangle' || kind === 'circle') {
      try {
        const area = await api.createArea(projectId, { geometry, name: 'Drawn section', category: 'unclassified' })
        pushHistory({ type: 'create', areaId: area.id })
        await refreshAreas()
        setSelectedId(area.id)
        setMode('select')
        setNotice('Polygon created. Set its name and category in the right panel.')
      } catch (err: any) { setError(err.message) }
      return
    }
    // annotations: add to an annotation layer
    try {
      const existing = layers.find(l => l.source === 'manual' && l.geom_type === (kind === 'line' ? 'LineString' : 'Point'))
      let layerId = existing?.id
      if (!layerId) {
        const created = await api.createAnnotationLayer(projectId, `Annotations (${kind})`, kind === 'line' ? 'LineString' : 'Point')
        layerId = created.id
      }
      await api.addFeature(layerId, { geometry, properties: { name: `Annotation ${new Date().toLocaleTimeString()}`, kind } })
      const fromMapExtent = await api.layers(projectId, true)
      setLayers(fromMapExtent)
      setMode('select')
      setNotice('Annotation saved to the map layers.')
    } catch (err: any) { setError(err.message) }
  }

  const toggleCategory = (c: Category) => {
    setVisibleCats(prev => (prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]))
  }

  const toggleLayerVisibility = async (layer: Layer) => {
    const next = !layer.visible
    setLayers(prev => prev.map(l => (l.id === layer.id ? { ...l, visible: next } : l)))
    try { await api.updateLayer(layer.id, { visible: next }) } catch { /* ignore */ }
  }

  const deleteLayer = async (layer: Layer) => {
    if (!confirm(`Delete layer "${layer.name}"?`)) return
    await api.deleteLayer(layer.id)
    setLayers(prev => prev.filter(l => l.id !== layer.id))
  }

  const runSearch = async () => {
    if (!projectId) return
    if (!searchQ.trim()) { setSearchResults([]); return }
    const res = await api.search(projectId, { q: searchQ.trim() })
    setSearchResults(res.results)
  }

  const focusArea = (a: Area) => {
    if (a.centroid_lon != null && a.centroid_lat != null) setFocus([a.centroid_lon, a.centroid_lat, 15])
    setSelectedId(a.id)
    setSearchResults([])
  }

  const saveCheckpoint = async () => {
    if (!projectId) return
    const label = prompt('Version label', `Checkpoint ${new Date().toLocaleString()}`)
    if (!label) return
    await api.createVersion(projectId, label)
    setNotice('Version saved. See Reports for history and restore.')
  }

  const dataQuality = (project?.settings?.last_analysis?.data_quality || {}) as any
  const gisCount = layers.filter(l => l.kind === 'vector').length
  const rasterCount = layers.filter(l => l.kind === 'raster').length
  const readOnly = project?.role === 'viewer' || user?.role === 'viewer'

  if (loading) return <Spinner label="Loading project workspace…" />
  if (!projectId) return (
    <div className="panel mx-auto mt-10 max-w-lg p-8 text-center">
      <h2 className="text-lg font-semibold">No project selected</h2>
      <p className="muted mt-2 text-sm">Create a project, upload a map file, then open the analyzer.</p>
      <button className="btn btn-primary mt-4" onClick={() => navigate('/projects')}>Go to projects</button>
    </div>
  )

  return (
                <div className="workspace-layout relative flex h-[calc(100vh-120px)] min-h-[560px] gap-3">
        {/* LEFT SIDEBAR */}
        {leftOpen && (
        <aside className={`workspace-side mobile-open flex w-[248px] shrink-0 flex-col gap-2 overflow-hidden`}>
          <div className="panel p-3">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{project?.name}</div>
                <div className="text-[11px] muted">{areas.length} sections · {layers.length} layers · {fmtArea(analytics?.totals.area_sqm ?? 0)}</div>
              </div>
              <button className="btn btn-ghost px-1.5 py-1" onClick={() => setLeftOpen(false)} title="Hide panel"><ChevronLeft size={15} /></button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button className="btn btn-primary text-xs" onClick={() => setAnalyzeOpen(true)} disabled={readOnly || !layers.length}>
                <Play size={13} /> Analyze
              </button>
              <button className="btn text-xs" onClick={() => setAnalyzeOpen(true)} disabled={readOnly || !layers.length}>
                <Sliders size={13} /> Settings
              </button>
            </div>
          </div>

          {run && !['done', 'cancelled'].includes(run.status) && (
            <div className="panel p-3">
              <div className="flex items-center gap-2 text-xs font-medium">
                <Loader2 size={13} className="animate-spin text-cyan-400" /> {run.stage || 'Queued'}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--line)' }}>
                <div className="h-full bg-cyan-400 transition-all" style={{ width: `${run.progress}%` }} />
              </div>
              <div className="mt-1 text-[11px] muted">{run.progress}% — {run.message}</div>
            </div>
          )}

          {notice && (
            <div className="panel flex items-start gap-2 p-2.5 text-[11px]">
              <span className="flex-1">{notice}</span>
              <button onClick={() => setNotice('')}><X size={12} /></button>
            </div>
          )}
          {error && (
            <div className="panel flex items-start gap-2 border-rose-500/30 p-2.5 text-[11px] text-rose-300">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span className="flex-1">{error}</span>
              <button onClick={() => setError('')}><X size={12} /></button>
            </div>
          )}

          <div className="flex border-b text-xs" style={{ borderColor: 'var(--line)' }}>
            {(['tools', 'layers'] as const).map(t => (
              <button key={t} onClick={() => setTab(t)}
                className={`flex-1 px-3 py-2 capitalize ${tab === t ? 'border-b-2 border-cyan-400 text-cyan-400' : 'muted'}`}>
                {t === 'tools' ? 'Tools' : 'Layers'}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
            {tab === 'tools' && (
              <>
                <div className="panel p-2.5">
                  <div className="card-title mb-2 flex items-center gap-1.5"><Search size={12} /> Smart area search</div>
                  <div className="flex gap-1.5">
                    <input className="input" placeholder="Name, code, category" value={searchQ}
                      onChange={e => setSearchQ(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') runSearch() }} />
                    <button className="btn px-2" onClick={runSearch}><Search size={13} /></button>
                  </div>
                  <button className="mt-1 text-[10px] text-cyan-400" onClick={() => {
                    if (!projectId) return
                    api.search(projectId, { lat: cursor?.[1] ?? 0, lon: cursor?.[0] ?? 0, radius_km: 2 } as any)
                      .then(r => setSearchResults(r.results)).catch(() => undefined)
                  }}>Search near cursor {cursor ? `(${cursor[1].toFixed(4)}, ${cursor[0].toFixed(4)})` : ''}</button>
                  {searchResults.length > 0 && (
                    <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                      {searchResults.map(a => (
                        <button key={a.id} className="panel-2 block w-full p-2 text-left text-[11px] hover:border-cyan-400"
                          onClick={() => focusArea(a)}>
                          <div className="flex justify-between"><span className="font-medium">{a.name}</span><span className="muted">{a.area_code}</span></div>
                          <div className="muted">{categoryLabel(a.category)} · {fmtArea(a.area_sqm)}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="panel p-2.5">
                  <div className="card-title mb-2">Drawing & measurement</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {TOOLS.map(t => (
                      <button key={t.mode} title={t.label}
                        className={`btn flex-col gap-1 px-1 py-2 text-[9px] ${mode === t.mode ? 'btn-active' : ''}`}
                        onClick={() => { setMode(t.mode); setSplitPending(false); setEditAreaId(null) }} disabled={readOnly}>
                        <t.icon size={15} />
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    <button className={`btn text-[11px] ${editAreaId ? 'btn-active' : ''}`} disabled={!selected || readOnly}
                      onClick={() => {
                        if (editAreaId) { setEditAreaId(null); setMode('select') }
                        else if (selected) { setEditAreaId(selected.id); setMode('edit'); setRightOpen(true) }
                      }}>
                      <Pencil size={12} /> {editAreaId ? 'Done editing' : 'Edit vertices'}
                    </button>
                    <button className={`btn text-[11px] ${splitPending ? 'btn-active' : ''}`} disabled={!selected || readOnly}
                      onClick={() => { setSplitPending(true); setMode('draw-line'); setRightOpen(false) }}>
                      <Crosshair size={12} /> Split tool
                    </button>
                  </div>
                  {splitPending && <p className="mt-1 text-[10px] text-amber-400">Draw a line across the selected section to split it. Esc cancels.</p>}
                </div>

                <div className="panel p-2.5">
                  <div className="card-title mb-2">Categories</div>
                  <div className="space-y-1">
                    {CATEGORIES.map(c => (
                      <label key={c} className="flex cursor-pointer items-center gap-2 text-[11px]">
                        <input type="checkbox" checked={visibleCats.includes(c)} onChange={() => toggleCategory(c)} />
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: categoryColor(c) }} />
                        <span className="flex-1">{categoryLabel(c)}</span>
                        <span className="muted">{areas.filter(a => a.category === c).length}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="panel p-2.5">
                  <div className="card-title mb-2">Data quality</div>
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between"><span className="muted">Method</span><span>{dataQuality.method || 'not run'}</span></div>
                    <div className="flex justify-between"><span className="muted">Confidence</span><span>{dataQuality.overall_confidence != null ? `${Math.round(dataQuality.overall_confidence * 100)}%` : '—'}</span></div>
                    <div className="flex justify-between"><span className="muted">Vector layers</span><span>{gisCount}</span></div>
                    <div className="flex justify-between"><span className="muted">Raster layers</span><span>{rasterCount}</span></div>
                    <div className="flex justify-between"><span className="muted">OSM</span><span>{dataQuality.notes?.some((n: string) => n.includes('OSM')) ? 'limited' : 'checked'}</span></div>
                  </div>
                  <div className="mt-2 text-[10px] muted">Grid fallback sections are labelled “grid”. Image classes are candidates, not verified land use.</div>
                </div>
              </>
            )}

            {tab === 'layers' && (
              <div className="panel p-2.5">
                <div className="card-title mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1"><Layers3 size={12} /> GIS layers</span>
                  <button className="btn btn-ghost px-1 py-0.5" title="Upload" onClick={() => navigate(`/upload?project=${projectId}`)}><Plus size={13} /></button>
                </div>
                {layers.length === 0 && <div className="text-[11px] muted">No layers yet. Upload a map file.</div>}
                <div className="space-y-1.5">
                  {layers.map(layer => (
                    <div key={layer.id} className="panel-2 p-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => toggleLayerVisibility(layer)} title="Visibility">
                          {layer.visible ? <Eye size={13} /> : <EyeOff size={13} className="muted" />}
                        </button>
                        <span className="min-w-0 flex-1 truncate font-medium">{layer.name}</span>
                        <button className="text-rose-400/80" onClick={() => deleteLayer(layer)} disabled={readOnly}><Trash2 size={12} /></button>
                      </div>
                      <div className="mt-1 flex items-center gap-2 muted">
                        <span className="truncate">{layer.kind === 'raster' ? 'raster image' : `${layer.feature_count} features`}</span>
                        <span className="ml-auto">{layer.crs || 'unknown CRS'}</span>
                      </div>
                      {layer.meta?.warnings?.length ? <div className="mt-1 text-amber-400/80">{layer.meta.warnings[0]}</div> : null}
                      {layer.meta?.needs_georef && (
                        <button className="btn mt-1 w-full px-1 py-1 text-[10px]" onClick={() => setGeorefLayer(layer)}>Georeference image</button>
                      )}
                    </div>
                  ))}
                </div>
                <button className="btn mt-2 w-full text-[11px]" onClick={() => navigate(`/upload?project=${projectId}`)}>
                  <UploadCloud size={12} /> Upload more data
                </button>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* CENTER */}
      <section className="workspace-map relative flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div className="panel flex flex-wrap items-center gap-1 p-1.5">
          <button className="btn btn-ghost px-2 py-1.5 lg:hidden" onClick={() => setLeftOpen(true)} title="Open tools"><Sliders size={14} /></button>
          <button className="btn btn-ghost px-2 py-1.5 lg:hidden" onClick={() => setRightOpen(true)} title="Open section details"><ChevronRight size={14} /></button>
          <button className="btn btn-ghost px-2 py-1.5 max-lg:hidden" onClick={() => setLeftOpen(v => !v)} title="Toggle left panel"><ChevronLeft size={14} /></button>
          <span className="mx-1 hidden text-[11px] muted sm:block">Basemap</span>
          <div className="flex gap-1">
            {(['street', 'satellite', 'terrain'] as const).map(s => (
              <button key={s} className={`btn px-2 py-1 text-[11px] capitalize ${baseStyle === s ? 'btn-active' : ''}`} onClick={() => setBaseStyle(s)}>{s}</button>
            ))}
          </div>
          <div className="mx-1 h-5 w-px" style={{ background: 'var(--line)' }} />
          <button className={`btn px-2 py-1 text-[11px] ${showAreas ? 'btn-active' : ''}`} onClick={() => setShowAreas(v => !v)}>
            {showAreas ? <Eye size={12} /> : <EyeOff size={12} />} Sections
          </button>
          <label className="ml-1 hidden items-center gap-1 text-[10px] muted md:flex">
            Opacity
            <input type="range" min={0.05} max={0.9} step={0.05} value={areaOpacity} onChange={e => setAreaOpacity(Number(e.target.value))} className="w-16" />
          </label>
          <div className="ml-auto flex items-center gap-1">
            <button className="btn px-2 py-1" title="Undo" onClick={undoAction} disabled={!history.length}><Undo2 size={14} /></button>
            <button className="btn px-2 py-1" title="Redo" onClick={redoAction} disabled={!redo.length}><Redo2 size={14} /></button>
            <button className="btn px-2 py-1" title="Save version" onClick={saveCheckpoint}><Save size={14} /></button>
            <button className="btn px-2 py-1" title="Import data" onClick={() => navigate(`/upload?project=${projectId}`)}><UploadCloud size={14} /></button>
            <button className="btn px-2 py-1" title="Export" onClick={() => setExportOpen(true)}><Download size={14} /></button>
            <button className="btn btn-primary px-2.5 py-1 text-[11px]" onClick={() => setAnalyzeOpen(true)} disabled={readOnly || !layers.length}><Play size={12} /> Analyze</button>
          </div>
        </div>

        <div className="panel relative min-h-0 flex-1 overflow-hidden p-1">
          <MapView
            areas={areas}
            layers={layers}
            selectedAreaId={selectedId}
            onSelectArea={(id) => { setSelectedId(id); if (id) setRightOpen(true) }}
            baseStyle={baseStyle}
            showAreas={showAreas}
            visibleCategories={visibleCats}
            areaOpacity={areaOpacity}
            mode={mode}
            editAreaId={editAreaId}
            onEditGeometry={handleGeometryEdit}
            onEditCommit={() => refreshAreas()}
            onDraw={handleDraw}
            onCoords={(lon, lat) => setCursor([lon, lat])}
            focus={focus}
            fitKey={fitKey}
          />
          <div className="pointer-events-none absolute bottom-2 left-3 z-10 rounded-lg bg-black/55 px-2 py-1 font-mono text-[10px] text-slate-100">
            {cursor ? `${cursor[1].toFixed(5)}, ${cursor[0].toFixed(5)}` : 'Move the cursor to read coordinates'}
          </div>
          {!rightOpen && (
            <button className="btn absolute right-2 top-2 z-10 px-2 py-1" onClick={() => setRightOpen(true)}><ChevronLeft size={14} /></button>
          )}
        </div>

        <div className="panel flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 text-[11px]">
          <span><span className="muted">Sections</span> <b>{areas.length}</b></span>
          <span><span className="muted">Area</span> <b>{fmtArea(analytics?.totals.area_sqm ?? 0)}</b></span>
          <span><span className="muted">Buildings</span> <b>{fmtNum(analytics?.totals.buildings ?? 0)}</b></span>
          <span><span className="muted">Road length</span> <b>{fmtNum(analytics?.totals.road_length_m ?? 0)} m</b></span>
          <span className="hidden sm:inline"><span className="muted">Intersections</span> <b>{fmtNum(analytics?.totals.intersections ?? 0)}</b></span>
          <span className="ml-auto muted hidden md:inline">Last run {dataQuality.method ? `· ${dataQuality.method}` : '· not analyzed'}</span>
          <button className="btn btn-ghost px-1.5 py-0.5" title="Fit to project" onClick={() => { setFocus(null); setFitKey(k => k + 1) }}><RefreshCw size={12} /></button>
        </div>
      </section>

      {/* RIGHT SIDEBAR */}
      {rightOpen && (
        <aside className={`workspace-side mobile-open flex w-[312px] shrink-0 flex-col overflow-hidden panel`}>
          <div className="flex items-center justify-between border-b px-3 py-2" style={{ borderColor: 'var(--line)' }}>
            <span className="text-xs font-semibold">Section details</span>
            <button className="btn btn-ghost px-1.5 py-1" onClick={() => setRightOpen(false)}><ChevronRight size={15} /></button>
          </div>
          <div className="min-h-0 flex-1">
            <AreaPanel
              area={selected}
              readOnly={readOnly}
              editingVertices={editAreaId === selected?.id}
              onToggleEdit={() => {
                if (!selected) return
                if (editAreaId) { setEditAreaId(null); setMode('select') }
                else { setEditAreaId(selected.id); setMode('edit') }
              }}
              onSave={handleAreaSave}
              onDelete={handleDeleteArea}
              onSplit={() => { setSplitPending(true); setMode('draw-line'); setNotice('Draw a line across the section to split it.') }}
              onMerge={() => setMergeOpen(true)}
              onClose={() => setSelectedId(null)}
            />
          </div>
        </aside>
      )}

      {/* ANALYZE MODAL */}
      {analyzeOpen && (
        <Modal title="Analyze map" onClose={() => setAnalyzeOpen(false)} width="max-w-xl">
          <div className="space-y-4 text-xs">
            <div className="panel-2 p-3">
              <div className="font-medium">What the engine will do</div>
              <ul className="muted mt-1 list-inside list-disc space-y-0.5 text-[11px]">
                <li>Read vector layers, detect roads and intersections.</li>
                <li>Buffer roads and split the extent into sections.</li>
                <li>Classify land use from real attributes (and OSM if enabled).</li>
                <li>Count buildings, measure road coverage, compute areas.</li>
              </ul>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Road width buffer (m)">
                <input className="input" type="number" min={2} max={60} value={analyzeParams.road_buffer_m}
                  onChange={e => setAnalyzeParams(p => ({ ...p, road_buffer_m: Number(e.target.value) }))} />
              </Field>
              <Field label="Minimum section area (m²)">
                <input className="input" type="number" min={50} value={analyzeParams.min_area_sqm}
                  onChange={e => setAnalyzeParams(p => ({ ...p, min_area_sqm: Number(e.target.value) }))} />
              </Field>
              <Field label="Grid fallback cells">
                <input className="input" type="number" min={2} max={20} value={analyzeParams.grid_size}
                  onChange={e => setAnalyzeParams(p => ({ ...p, grid_size: Number(e.target.value) }))} />
              </Field>
              <div className="space-y-2 pt-4">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={analyzeParams.fetch_osm}
                    onChange={e => setAnalyzeParams(p => ({ ...p, fetch_osm: e.target.checked }))} />
                  Enrich with OpenStreetMap
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={analyzeParams.include_image_analysis}
                    onChange={e => setAnalyzeParams(p => ({ ...p, include_image_analysis: e.target.checked }))} />
                  Image heuristics (rasters)
                </label>
              </div>
            </div>
            {layers.some(l => l.kind === 'raster' && l.meta?.needs_georef) && (
              <div className="panel-2 border-amber-500/30 p-3 text-[11px] text-amber-300">
                A raster layer needs georeferencing. Set its bounding box in the Layers tab first, or upload with a bounding box.
              </div>
            )}
            <Field label="Notes (saved in the run log)">
              <textarea className="textarea min-h-[60px]" value={analyzeParams.notes}
                onChange={e => setAnalyzeParams(p => ({ ...p, notes: e.target.value }))} />
            </Field>
            <p className="text-[11px] muted">Land-use accuracy depends on your data. Without land-use attributes or OSM, sections are classified as unclassified and confidence is low. The interface never presents guesses as facts.</p>
            <button className="btn btn-primary w-full" onClick={startAnalysis} disabled={submitting}>
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Start analysis
            </button>
          </div>
        </Modal>
      )}

      {exportOpen && projectId && (
        <ExportModal projectId={projectId} areas={areas} layers={layers} selectedAreaId={selectedId} onClose={() => setExportOpen(false)} />
      )}

      {mergeOpen && projectId && selected && (
        <MergeModal projectId={projectId} areas={areas} selected={selected}
          onClose={() => setMergeOpen(false)}
          onDone={async (merged) => {
            setMergeOpen(false)
            setSelectedId(merged.id)
            await refreshAreas()
            setNotice('Sections merged.')
          }} />
      )}

      {georefLayer && projectId && (
        <GeorefModal projectId={projectId} layer={georefLayer}
          onClose={() => setGeorefLayer(null)}
          onDone={async () => { setGeorefLayer(null); await loadAll(projectId); setNotice('Layer georeferenced.') }} />
      )}
    </div>
  )
}

function MergeModal({ projectId, areas, selected, onClose, onDone }: {
  projectId: number; areas: Area[]; selected: Area; onClose: () => void; onDone: (a: Area) => void
}) {
  const [ids, setIds] = useState<number[]>([selected.id])
  const [name, setName] = useState(`Merged ${selected.name}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal title="Merge sections" onClose={onClose}>
      <div className="space-y-3 text-xs">
        <p className="muted">Select two or more adjoining sections. The merged geometry keeps total area and combines statistics.</p>
        <input className="input" value={name} onChange={e => setName(e.target.value)} />
        <div className="panel-2 max-h-64 space-y-1 overflow-y-auto p-2">
          {areas.map(a => (
            <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-black/5 dark:hover:bg-white/5">
              <input type="checkbox" checked={ids.includes(a.id)} onChange={() => setIds(prev => prev.includes(a.id) ? prev.filter(x => x !== a.id) : [...prev, a.id])} />
              <span className="h-2 w-2 rounded-full" style={{ background: categoryColor(a.category) }} />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span className="muted">{a.area_code}</span>
            </label>
          ))}
        </div>
        {error && <div className="text-rose-400">{error}</div>}
        <button className="btn btn-primary w-full" disabled={ids.length < 2 || busy}
          onClick={async () => {
            setBusy(true); setError('')
            try { onDone(await api.mergeAreas(projectId, ids, name)) }
            catch (err: any) { setError(err.message) }
            finally { setBusy(false) }
          }}>
          {busy ? 'Merging…' : `Merge ${ids.length} sections`}
        </button>
      </div>
    </Modal>
  )
}

function GeorefModal({ projectId, layer, onClose, onDone }: { projectId: number; layer: Layer; onClose: () => void; onDone: () => void }) {
  const bbox0 = (layer.meta?.bbox as number[] | undefined) || [0, 0, 0, 0]
  const [vals, setVals] = useState(bbox0.map(String))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal title="Georeference image" onClose={onClose}>
      <div className="space-y-3 text-xs">
        <p className="muted">Enter the geographic bounding box of “{layer.name}” in decimal degrees. This anchors the image on the map and enables image analysis.</p>
        <div className="grid grid-cols-2 gap-2">
          {['West', 'South', 'East', 'North'].map((label, i) => (
            <Field key={label} label={label}>
              <input className="input" value={vals[i]} onChange={e => setVals(v => v.map((x, idx) => idx === i ? e.target.value : x))} />
            </Field>
          ))}
        </div>
        {error && <div className="text-rose-400">{error}</div>}
        <button className="btn btn-primary w-full" disabled={busy}
          onClick={async () => {
            setBusy(true); setError('')
            try {
              const bbox = vals.map(Number)
              if (bbox.some(Number.isNaN) || bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) throw new Error('Invalid bounding box: west < east and south < north are required')
              await api.georeference(projectId, layer.id, bbox)
              onDone()
            } catch (err: any) { setError(err.message) }
            finally { setBusy(false) }
          }}>
          {busy ? 'Saving…' : 'Save georeference'}
        </button>
        <p className="text-[10px] muted">Tip: you can find the bbox in any GIS tool or by copying the coordinates of two opposite corners.</p>
      </div>
    </Modal>
  )
}
