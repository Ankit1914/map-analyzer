import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderKanban, MapPinned, Building2, Route, UploadCloud, Play, ArrowRight, Loader2, Activity } from 'lucide-react'
import { api } from '../lib/api'
import type { Project, Run } from '../lib/types'
import { fmtArea, fmtNum, timeAgo } from '../lib/categories'
import { useAuth } from '../context/AuthContext'
import { LandUsePie } from '../components/Charts'
import type { Analytics } from '../lib/types'

export function Dashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [runs, setRuns] = useState<{ project: string; run: Run }[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const list = await api.projects()
        setProjects(list)
        const withAreas = list.find(p => (p.area_count ?? 0) > 0) || list[0]
        if (withAreas) {
          setAnalytics(await api.analytics(withAreas.id))
          const all: { project: string; run: Run }[] = []
          for (const p of list.slice(0, 4)) {
            const r = await api.runs(p.id).catch(() => [])
            if (r[0]) all.push({ project: p.name, run: r[0] })
          }
          setRuns(all.sort((a, b) => b.run.id - a.run.id))
        }
      } finally { setLoading(false) }
    })()
  }, [])

  const totalArea = projects.reduce((s, p) => s + (p.total_area_sqm || 0), 0)
  const totalSections = projects.reduce((s, p) => s + (p.area_count || 0), 0)

  if (loading) return <div className="flex items-center gap-2 p-8 text-sm muted"><Loader2 size={16} className="animate-spin" /> Loading dashboard…</div>

  const cards = [
    { label: 'Active projects', value: fmtNum(projects.filter(p => !p.archived).length), icon: FolderKanban, note: `${projects.length} total` },
    { label: 'Analyzed area', value: fmtArea(totalArea), icon: MapPinned, note: `${totalSections} sections` },
    { label: 'Buildings detected', value: fmtNum(analytics?.totals.buildings ?? 0), icon: Building2, note: 'across most recent project' },
    { label: 'Road network', value: `${fmtNum(analytics?.totals.road_length_m ?? 0)} m`, icon: Route, note: `${fmtNum(analytics?.totals.intersections ?? 0)} intersections` },
  ]

  return (
    <div className="space-y-5 fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Welcome back, {user?.name?.split(' ')[0] || 'analyst'}</h1>
          <p className="muted mt-1 text-sm">Upload geographical data, analyze land use, and produce reports.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn" onClick={() => navigate('/projects')}><FolderKanban size={14} /> Projects</button>
          <button className="btn btn-primary" onClick={() => navigate('/upload')}><UploadCloud size={14} /> Upload map</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(c => (
          <div key={c.label} className="panel p-4">
            <div className="flex items-center justify-between">
              <div className="card-title">{c.label}</div>
              <c.icon size={16} className="text-cyan-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold">{c.value}</div>
            <div className="muted text-[11px]">{c.note}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="panel p-4 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <div className="card-title">Recent projects</div>
              <p className="muted mt-0.5 text-[11px]">Open a project to use the analysis workspace.</p>
            </div>
            <button className="btn btn-ghost text-xs" onClick={() => navigate('/projects')}>View all <ArrowRight size={13} /></button>
          </div>
          <div className="mt-3 divide-y" style={{ borderColor: 'var(--line)' }}>
            {projects.slice(0, 5).map(p => (
              <button key={p.id} onClick={() => navigate(`/projects/${p.id}`)}
                className="flex w-full items-center gap-3 py-3 text-left hover:opacity-80">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400"><MapPinned size={16} /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="muted text-[11px]">{p.area_count ?? 0} sections · {fmtArea(p.total_area_sqm ?? 0)} · updated {timeAgo(p.updated_at)}</div>
                </div>
                <ArrowRight size={15} className="muted" />
              </button>
            ))}
            {projects.length === 0 && (
              <div className="py-8 text-center">
                <p className="text-sm font-medium">No projects yet</p>
                <p className="muted mt-1 text-xs">Create your first project and upload a map to begin.</p>
                <button className="btn btn-primary mt-3" onClick={() => navigate('/projects')}>Create project</button>
              </div>
            )}
          </div>
        </div>

        <div className="panel p-4">
          <div className="card-title">Latest land-use mix</div>
          {analytics ? <LandUsePie analytics={analytics} height={210} /> : <div className="muted flex h-[210px] items-center justify-center text-xs">Run an analysis to see charts</div>}
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className="panel-2 p-2"><div className="muted">Sections</div><div className="text-sm font-semibold">{fmtNum(analytics?.totals.sections ?? 0)}</div></div>
            <div className="panel-2 p-2"><div className="muted">Green space</div><div className="text-sm font-semibold">{analytics?.by_category.green?.percentage ?? 0}%</div></div>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <div className="card-title flex items-center gap-1.5"><Activity size={13} /> Analysis history</div>
          <div className="mt-3 space-y-2">
            {runs.length === 0 && <div className="muted text-xs">No analysis runs yet.</div>}
            {runs.map(({ project, run }) => (
              <div key={run.id} className="panel-2 flex items-center gap-2 p-2.5 text-xs">
                <span className={`h-2 w-2 rounded-full ${run.status === 'done' ? 'bg-emerald-400' : run.status === 'error' ? 'bg-rose-400' : 'bg-amber-400'}`} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{project}</div>
                  <div className="muted text-[11px]">Run #{run.id} · {run.status} · {timeAgo(run.started_at)}</div>
                </div>
                <span className="muted text-[11px]">{run.progress}%</span>
              </div>
            ))}
          </div>
        </div>
        <div className="panel p-4">
          <div className="card-title">Quick start</div>
          <ol className="mt-3 space-y-2 text-xs">
            {[
              ['Create a project', 'Name it and set a short description.', '/projects'],
              ['Upload map files', 'SHP, GeoJSON, KML, GeoPackage, GeoTIFF, CSV, DXF, images, PDF.', '/upload'],
              ['Run analysis', 'Detect roads, segment areas, classify land use.', '/workspace'],
              ['Review and export', 'Edit boundaries, compare versions, export GIS and PDF.', '/reports'],
            ].map(([title, desc, to], i) => (
              <li key={title}>
                <button className="panel-2 flex w-full items-start gap-2 p-2.5 text-left" onClick={() => navigate(to)}>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-[10px] font-semibold text-cyan-400">{i + 1}</span>
                  <span><span className="font-medium">{title}</span><span className="muted block text-[11px]">{desc}</span></span>
                  <Play size={12} className="ml-auto mt-1 muted" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
