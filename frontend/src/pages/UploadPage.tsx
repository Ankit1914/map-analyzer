import { useEffect, useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Trash2, FileUp, Loader2, Map as MapIcon } from 'lucide-react'
import { api } from '../lib/api'
import type { Project, UploadRecord } from '../lib/types'
import { UploadZone } from '../components/UploadZone'
import { fmtBytes, timeAgo } from '../lib/categories'
import { useAuth } from '../context/AuthContext'

export function UploadPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(params.get('project') ? Number(params.get('project')) : null)
  const [uploads, setUploads] = useState<UploadRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    api.projects().then(list => {
      setProjects(list)
      if (!projectId && list.length) setProjectId(list[0].id)
      setLoading(false)
    }).catch(err => { setError(err.message); setLoading(false) })
  }, [])

  const loadUploads = async (pid: number) => {
    try { setUploads(await api.uploads(pid)) } catch (err: any) { setError(err.message) }
  }

  useEffect(() => { if (projectId) loadUploads(projectId) }, [projectId])

  if (loading) return <div className="flex items-center gap-2 p-6 text-sm muted"><Loader2 size={15} className="animate-spin" /> Loading…</div>

  return (
    <div className="space-y-4 fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Upload map data</h1>
          <p className="muted mt-1 text-sm">Files are validated, parsed and converted to WGS84 GeoJSON layers.</p>
        </div>
        <div className="min-w-[220px]">
          <select className="select" value={projectId ?? ''} onChange={e => setProjectId(Number(e.target.value))}>
            <option value="" disabled>Select a project</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>

      {error && <div className="panel border-rose-500/30 px-3 py-2 text-xs text-rose-300">{error}</div>}

      {projects.length === 0 ? (
        <div className="panel p-8 text-center">
          <MapIcon size={22} className="mx-auto muted" />
          <p className="mt-2 text-sm font-medium">Create a project first</p>
          <p className="muted mt-1 text-xs">Uploads belong to a project, together with its analysis.</p>
          <button className="btn btn-primary mt-3" onClick={() => navigate('/projects')}>Create project</button>
        </div>
      ) : projectId ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="panel p-4">
            <UploadZone projectId={projectId} onUploaded={() => { loadUploads(projectId); api.projects().then(setProjects) }} />
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="btn flex-1 text-xs" onClick={() => navigate(`/projects/${projectId}`)}>Open analyzer</button>
              <button className="btn flex-1 text-xs" onClick={() => navigate(`/projects/${projectId}/layers`)}>Manage layers</button>
            </div>
          </div>
          <div className="panel p-4">
            <div className="card-title flex items-center justify-between">
              <span>Upload history</span>
              <span className="text-[10px] normal-case muted">{uploads.length} files</span>
            </div>
            <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto">
              {uploads.length === 0 && <div className="muted text-xs">No uploads for this project yet.</div>}
              {uploads.map(u => (
                <div key={u.id} className="panel-2 p-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <FileUp size={13} className="muted shrink-0" />
                    <span className="min-w-0 flex-1 truncate font-medium">{u.original_name}</span>
                    {user?.role !== 'viewer' && (
                      <button className="text-rose-400/80" title="Delete upload and its layers" onClick={async () => {
                        if (!confirm(`Delete ${u.original_name} and its layers?`)) return
                        await api.deleteUpload(projectId, u.id)
                        loadUploads(projectId)
                      }}><Trash2 size={13} /></button>
                    )}
                  </div>
                  <div className="muted mt-1 flex flex-wrap gap-x-3">
                    <span>{u.format?.toUpperCase()}</span>
                    <span>{fmtBytes(u.size)}</span>
                    <span>{u.layer_count} layers</span>
                    <span>{u.crs || 'CRS unknown'}</span>
                    <span>{timeAgo(u.created_at)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className={`badge text-[10px] ${u.status === 'error' ? 'text-rose-400' : u.status === 'needs_georef' ? 'text-amber-400' : 'text-emerald-400'}`}>{u.status}</span>
                    {u.error && <span className="text-[10px] text-rose-300">{u.error}</span>}
                  </div>
                  {(u.meta?.warnings as string[] | undefined)?.map((w: string, i: number) => <div key={i} className="mt-1 text-[10px] text-amber-300/80">⚠ {w}</div>)}
                </div>
              ))}
            </div>
            <p className="muted mt-3 text-[11px]">For a shapefile, upload .shp, .dbf, .shx and .prj together, or upload one ZIP. CRS is read from .prj or GeoPackage metadata and converted to WGS84.</p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
