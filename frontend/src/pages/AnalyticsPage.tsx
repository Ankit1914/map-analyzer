import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Building2, Route, MapPinned, Trees, Percent, GitCompare, Lightbulb, Download } from 'lucide-react'
import { api } from '../lib/api'
import type { Analytics, CompareResult, Project } from '../lib/types'
import { LandUsePie, CategoryBars, BuildingDensityChart, RoadCoverageChart } from '../components/Charts'
import { CATEGORIES, categoryColor, categoryLabel, fmtArea, fmtNum } from '../lib/categories'
import { Modal } from '../components/ui'

export function AnalyticsPage() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [category, setCategory] = useState('')
  const [minArea, setMinArea] = useState('')
  const [loading, setLoading] = useState(true)
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareIds, setCompareIds] = useState<number[]>([])
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.projects().then(list => {
      setProjects(list)
      if (list.length) setProjectId(list[0].id)
    }).catch(err => setError(err.message))
  }, [])

  useEffect(() => {
    if (!projectId) return
    setLoading(true)
    const params: Record<string, string> = {}
    if (category) params.category = category
    if (minArea) params.min_area_sqm = minArea
    api.analytics(projectId, params).then(setAnalytics).catch(err => setError(err.message)).finally(() => setLoading(false))
  }, [projectId, category, minArea])

  const filteredSections = useMemo(() => analytics?.sections ?? [], [analytics])

  if (!projects.length && !loading) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-8 text-center">
        <h2 className="text-lg font-semibold">No projects yet</h2>
        <p className="muted mt-2 text-sm">Create a project and run an analysis to see analytics.</p>
        <button className="btn btn-primary mt-4" onClick={() => navigate('/projects')}>Go to projects</button>
      </div>
    )
  }

  return (
    <div className="space-y-4 fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Analytics</h1>
          <p className="muted mt-1 text-sm">Measured areas and land-use distribution from the analysis engine.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select className="select min-w-[200px]" value={projectId ?? ''} onChange={e => setProjectId(Number(e.target.value))}>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn text-xs" onClick={() => { setCompareOpen(true); setCompareIds(projectId ? [projectId] : []) }}>
            <GitCompare size={14} /> Compare
          </button>
          <button className="btn text-xs" onClick={() => projectId && navigate(`/projects/${projectId}`)}>
            <MapPinned size={14} /> Open map
          </button>
        </div>
      </div>

      {error && <div className="panel border-rose-500/30 px-3 py-2 text-xs text-rose-300">{error}</div>}

      <div className="panel flex flex-wrap items-end gap-3 p-3">
        <label className="text-xs muted">Category
          <select className="select mt-1 min-w-[160px]" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </select>
        </label>
        <label className="text-xs muted">Minimum area (m²)
          <input className="input mt-1 w-[150px]" type="number" min={0} value={minArea} onChange={e => setMinArea(e.target.value)} placeholder="0" />
        </label>
        {(category || minArea) && <button className="btn text-xs" onClick={() => { setCategory(''); setMinArea('') }}>Clear filters</button>}
        <span className="ml-auto text-[11px] muted">{filteredSections.length} sections in view</span>
      </div>

      {loading || !analytics ? <div className="flex items-center gap-2 p-6 text-sm muted"><Loader2 size={15} className="animate-spin" /> Loading analytics…</div> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Total area', value: fmtArea(analytics.totals.area_sqm), note: `${fmtNum(analytics.totals.area_hectares, 2)} ha · ${fmtNum(analytics.totals.area_acres, 2)} ac`, icon: MapPinned },
              { label: 'Sections', value: fmtNum(analytics.totals.sections), note: 'auto and manual', icon: Percent },
              { label: 'Buildings', value: fmtNum(analytics.totals.buildings), note: `${analytics.totals.avg_building_density_per_ha} per ha avg`, icon: Building2 },
              { label: 'Road length', value: `${fmtNum(analytics.totals.road_length_m)} m`, note: `${analytics.totals.road_density_km_per_km2} km/km²`, icon: Route },
            ].map(c => (
              <div key={c.label} className="panel p-4">
                <div className="flex items-center justify-between"><div className="card-title">{c.label}</div><c.icon size={16} className="text-cyan-400" /></div>
                <div className="mt-2 text-2xl font-semibold">{c.value}</div>
                <div className="muted text-[11px]">{c.note}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="panel p-4">
              <div className="card-title">Land-use share</div>
              <LandUsePie analytics={analytics} />
            </div>
            <div className="panel p-4 lg:col-span-2">
              <div className="card-title">Area by category (hectares)</div>
              <CategoryBars analytics={analytics} />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="panel p-4">
              <div className="card-title">Building density (top 20 sections)</div>
              <BuildingDensityChart analytics={analytics} />
            </div>
            <div className="panel p-4">
              <div className="card-title">Road coverage by section</div>
              <RoadCoverageChart analytics={analytics} />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="panel p-4 lg:col-span-2">
              <div className="card-title">Sections table</div>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="muted">
                    <tr className="border-b" style={{ borderColor: 'var(--line)' }}>
                      {['Code', 'Name', 'Category', 'Area', 'Buildings', 'Density', 'Road %', 'Confidence'].map(h => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSections.slice(0, 80).map(s => (
                      <tr key={s.id} className="border-b last:border-0" style={{ borderColor: 'var(--line)' }}>
                        <td className="py-1.5 pr-3 font-mono">{s.area_code}</td>
                        <td className="max-w-[160px] truncate py-1.5 pr-3">{s.name}</td>
                        <td className="py-1.5 pr-3"><span className="badge" style={{ color: categoryColor(s.category), borderColor: categoryColor(s.category) + '55' }}>{categoryLabel(s.category)}</span></td>
                        <td className="py-1.5 pr-3">{s.area_hectares} ha</td>
                        <td className="py-1.5 pr-3">{s.building_count}</td>
                        <td className="py-1.5 pr-3">{s.building_density_per_ha}</td>
                        <td className="py-1.5 pr-3">{s.road_coverage_pct}%</td>
                        <td className="py-1.5 pr-3">{Math.round(s.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-4">
              <div className="panel p-4">
                <div className="card-title flex items-center gap-1.5"><Trees size={13} /> Land-use totals</div>
                <div className="mt-2 space-y-1.5">
                  {Object.entries(analytics.by_category).filter(([, v]) => v.area_sqm > 0).map(([k, v]) => (
                    <div key={k} className="flex items-center gap-2 text-[11px]">
                      <span className="h-2 w-2 rounded-sm" style={{ background: v.color }} />
                      <span className="flex-1">{v.label}</span>
                      <span className="muted">{v.percentage}%</span>
                      <span className="w-16 text-right">{fmtArea(v.area_sqm)}</span>
                    </div>
                  ))}
                </div>
              </div>
              {analytics.recommendations && (
                <div className="panel p-4">
                  <div className="card-title flex items-center gap-1.5"><Lightbulb size={13} /> AI suggestions</div>
                  <div className="mt-2 space-y-2">
                    {analytics.recommendations.suggestions.slice(0, 4).map((s, i) => (
                      <div key={i} className="panel-2 p-2 text-[11px]">
                        <div className="font-medium">{s.title}</div>
                        <div className="muted mt-0.5">{s.detail}</div>
                      </div>
                    ))}
                  </div>
                  <p className="muted mt-2 text-[10px]">{analytics.recommendations.disclaimer}</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {compareOpen && (
        <Modal title="Compare projects" onClose={() => { setCompareOpen(false); setCompareResult(null) }} width="max-w-2xl">
          <div className="space-y-3 text-xs">
            <p className="muted">Select two or more projects. The comparison uses measured areas and section statistics.</p>
            <div className="panel-2 max-h-56 space-y-1 overflow-y-auto p-2">
              {projects.map(p => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1">
                  <input type="checkbox" checked={compareIds.includes(p.id)}
                    onChange={() => setCompareIds(prev => prev.includes(p.id) ? prev.filter(x => x !== p.id) : [...prev, p.id])} />
                  <span className="flex-1 truncate">{p.name}</span>
                  <span className="muted">{p.area_count ?? 0} sections</span>
                </label>
              ))}
            </div>
            <button className="btn btn-primary w-full" disabled={compareIds.length < 2}
              onClick={async () => {
                try { setCompareResult(await api.compare(compareIds)) } catch (err: any) { setError(err.message) }
              }}>Compare {compareIds.length} projects</button>
            {compareResult && (
              <div className="space-y-3">
                <div className="panel-2 overflow-x-auto p-3">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="muted border-b" style={{ borderColor: 'var(--line)' }}>
                        <th className="py-1.5 pr-3">Metric</th>
                        {compareResult.labels.map((l, i) => <th key={i} className="py-1.5 pr-3">{l}</th>)}
                        <th className="py-1.5">Difference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Area (ha)', 'area_hectares'], ['Buildings', 'buildings'], ['Road length (m)', 'road_length_m'],
                        ['Road density', 'road_density_km_per_km2'], ['Intersections', 'intersections'], ['Sections', 'sections'],
                      ].map(([label, key]) => (
                        <tr key={key} className="border-b last:border-0" style={{ borderColor: 'var(--line)' }}>
                          <td className="py-1.5 pr-3">{label}</td>
                          {compareResult.metrics[key]?.values.map((v, i) => <td key={i} className="py-1.5 pr-3">{fmtNum(v, 2)}</td>)}
                          <td className="py-1.5">{fmtNum(compareResult.metrics[key]?.diff ?? 0, 2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="panel-2 p-3">
                  <div className="font-medium">Land use differences (m²)</div>
                  <div className="mt-1 space-y-1">
                    {compareResult.land_use.map(row => (
                      <div key={row.category as string} className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="h-2 w-2 rounded-sm" style={{ background: row.color }} />
                        <span className="w-24">{row.label}</span>
                        {compareResult.labels.map((_, i) => <span key={i} className="w-20 text-right">{fmtNum(row[`v${i}`] ?? 0)}</span>)}
                      </div>
                    ))}
                  </div>
                </div>
                <button className="btn w-full text-xs" onClick={() => { setCompareOpen(false); navigate('/reports') }}>
                  <Download size={13} /> Open reports for export
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
