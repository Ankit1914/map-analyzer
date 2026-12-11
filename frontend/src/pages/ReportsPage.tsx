import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, Download, History, RotateCcw, Loader2, GitCompare, ShieldCheck, Plus } from 'lucide-react'
import { api } from '../lib/api'
import type { Project, Version } from '../lib/types'
import { fmtArea, fmtNum, timeAgo } from '../lib/categories'
import { Modal } from '../components/ui'
import { ExportModal } from '../components/ExportModal'
import type { Area, Layer } from '../lib/types'

export function ReportsPage() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [report, setReport] = useState<any>(null)
  const [versions, setVersions] = useState<Version[]>([])
  const [audit, setAudit] = useState<any[]>([])
  const [areas, setAreas] = useState<Area[]>([])
  const [layers, setLayers] = useState<Layer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  const [versionCompare, setVersionCompare] = useState<any>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.projects().then(list => {
      setProjects(list)
      if (list.length) setProjectId(list[0].id)
      else setLoading(false)
    }).catch(err => { setError(err.message); setLoading(false) })
  }, [])

  const load = async (pid: number) => {
    setLoading(true)
    try {
      const [r, v, a, areaData, layerData] = await Promise.all([
        api.report(pid), api.versions(pid), api.projectAudit(pid), api.areas(pid, { limit: 5000 }), api.layers(pid),
      ])
      setReport(r); setVersions(v); setAudit(a); setAreas(areaData.areas); setLayers(layerData)
    } catch (err: any) { setError(err.message) }
    finally { setLoading(false) }
  }

  useEffect(() => { if (projectId) load(projectId) }, [projectId])

  if (!projects.length && !loading) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-8 text-center">
        <h2 className="text-lg font-semibold">No projects yet</h2>
        <p className="muted mt-2 text-sm">Run an analysis first, then create reports here.</p>
        <button className="btn btn-primary mt-4" onClick={() => navigate('/projects')}>Go to projects</button>
      </div>
    )
  }

  return (
    <div className="space-y-4 fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Reports & versions</h1>
          <p className="muted mt-1 text-sm">Analysis summary, version history, audit trail and exports.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select className="select min-w-[200px]" value={projectId ?? ''} onChange={e => setProjectId(Number(e.target.value))}>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn btn-primary text-xs" onClick={() => setExportOpen(true)} disabled={!areas.length}>
            <Download size={14} /> Export report
          </button>
        </div>
      </div>

      {error && <div className="panel border-rose-500/30 px-3 py-2 text-xs text-rose-300">{error}</div>}

      {loading || !report ? <div className="flex items-center gap-2 p-6 text-sm muted"><Loader2 size={15} className="animate-spin" /> Loading report…</div> : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="panel p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="card-title flex items-center gap-1.5"><FileText size={13} /> Analysis summary</div>
                  <h2 className="mt-1 text-lg font-semibold">{report.project.name}</h2>
                  <p className="muted text-[11px]">{report.project.description || 'No description'} · generated {timeAgo(report.generated_at)}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ['Sections', fmtNum(report.summary.sections)],
                  ['Area', fmtArea(report.summary.area_sqm)],
                  ['Buildings', fmtNum(report.summary.buildings)],
                  ['Road length', `${fmtNum(report.summary.road_length_m)} m`],
                ].map(([l, v]) => (
                  <div key={l} className="panel-2 p-2.5"><div className="muted text-[10px] uppercase tracking-wide">{l}</div><div className="text-sm font-semibold">{v}</div></div>
                ))}
              </div>
              <div className="mt-3 space-y-1.5">
                {report.distribution.map((d: any) => (
                  <div key={d.category} className="flex items-center gap-2 text-[11px]">
                    <span className="w-24">{d.label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: 'var(--line)' }}>
                      <div className="h-full rounded-full" style={{ width: `${Math.min(100, d.percentage)}%`, background: d.color }} />
                    </div>
                    <span className="w-14 text-right muted">{d.percentage}%</span>
                  </div>
                ))}
              </div>
              {report.data_quality?.notes?.length > 0 && (
                <div className="panel-2 mt-3 p-2.5 text-[11px]">
                  <div className="font-medium">Data quality notes</div>
                  <ul className="muted mt-1 list-inside list-disc space-y-0.5">
                    {report.data_quality.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}
                  </ul>
                </div>
              )}
              <div className="panel-2 mt-3 p-2.5 text-[11px]">
                <div className="font-medium">Method</div>
                <ul className="muted mt-1 list-inside list-disc space-y-0.5">
                  {report.methodology.map((m: string, i: number) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-primary text-xs" onClick={() => setExportOpen(true)}><Download size={13} /> Export PDF / GIS</button>
                <button className="btn text-xs" onClick={() => navigate(`/projects/${projectId}`)}>Open map</button>
              </div>
            </div>

            <div className="panel p-4">
              <div className="card-title flex items-center gap-1.5"><History size={13} /> Version history</div>
              <div className="mt-2 space-y-2">
                {versions.length === 0 && <div className="muted text-xs">No versions yet. Versions are created automatically before and after analyses.</div>}
                {versions.map(v => (
                  <div key={v.id} className="panel-2 flex flex-wrap items-center gap-2 p-2 text-[11px]">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{v.label}</div>
                      <div className="muted">{v.area_count} sections · {timeAgo(v.created_at)}</div>
                    </div>
                    <button className="btn px-2 py-1 text-[10px]" onClick={async () => setVersionCompare(await api.compareVersion(projectId!, v.id))}>
                      <GitCompare size={11} /> Compare
                    </button>
                    <button className="btn px-2 py-1 text-[10px]" onClick={async () => {
                      if (!confirm(`Restore version "${v.label}"? Current sections are saved as a new version first.`)) return
                      await api.restoreVersion(projectId!, v.id)
                      await load(projectId!)
                    }}><RotateCcw size={11} /> Restore</button>
                  </div>
                ))}
              </div>
              <button className="btn mt-2 w-full text-xs" onClick={async () => {
                const label = prompt('Version label')
                if (!label) return
                await api.createVersion(projectId!, label)
                await load(projectId!)
              }}><Plus size={12} /> Save current state as version</button>
            </div>
          </div>

          <div className="space-y-4">
            <div className="panel p-4">
              <div className="card-title flex items-center gap-1.5"><ShieldCheck size={13} /> Audit trail</div>
              <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                {audit.length === 0 && <div className="muted text-xs">No activity recorded.</div>}
                {audit.map(a => (
                  <div key={a.id} className="text-[11px]">
                    <div className="flex justify-between gap-2"><span className="font-medium">{a.action}</span><span className="muted">{timeAgo(a.created_at)}</span></div>
                    <div className="muted truncate">{a.detail}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="panel p-4">
              <div className="card-title">Export formats</div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                {['GeoJSON', 'Shapefile', 'KML', 'GeoPackage', 'CSV', 'Excel', 'PDF report'].map(f => (
                  <div key={f} className="panel-2 px-2 py-1.5">{f}</div>
                ))}
              </div>
              <button className="btn mt-3 w-full text-xs" onClick={() => setExportOpen(true)}><Download size={12} /> Choose format</button>
              <p className="muted mt-2 text-[10px]">Map images can be captured from the map view with the browser or device screenshot tool. GeoJSON and GIS formats preserve geometry plus attributes in EPSG:4326.</p>
            </div>
          </div>
        </div>
      )}

      {exportOpen && projectId && (
        <ExportModal projectId={projectId} areas={areas} layers={layers} selectedAreaId={null} onClose={() => setExportOpen(false)} />
      )}

      {versionCompare && (
        <Modal title="Version comparison" onClose={() => setVersionCompare(null)}>
          <div className="space-y-2 text-xs">
            <p className="muted">{versionCompare.version.label} · {timeAgo(versionCompare.version.created_at)}</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="panel-2 p-2"><div className="muted">Sections then → now</div><div className="font-semibold">{versionCompare.old_sections} → {versionCompare.new_sections}</div></div>
              <div className="panel-2 p-2"><div className="muted">Area change</div><div className="font-semibold">{fmtArea(versionCompare.delta_sqm)}</div></div>
            </div>
            <div className="panel-2 p-2">
              <div className="muted">Added codes</div>
              <div className="break-words">{versionCompare.added.slice(0, 40).join(', ') || 'none'}</div>
            </div>
            <div className="panel-2 p-2">
              <div className="muted">Removed codes</div>
              <div className="break-words">{versionCompare.removed.slice(0, 40).join(', ') || 'none'}</div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
