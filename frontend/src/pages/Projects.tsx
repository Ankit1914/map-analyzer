import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Search, Copy, Archive, ArchiveRestore, Trash2, MapPinned, FolderKanban, Loader2 } from 'lucide-react'
import { api } from '../lib/api'
import type { Project } from '../lib/types'
import { fmtArea, timeAgo } from '../lib/categories'
import { Modal, Field } from '../components/ui'

export function Projects() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [archived, setArchived] = useState<Project[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const [active, arch] = await Promise.all([api.projects(false), api.projects(true)])
      setProjects(active); setArchived(arch)
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const list = (showArchived ? archived : projects).filter(p => p.name.toLowerCase().includes(q.toLowerCase()) || p.description?.toLowerCase().includes(q.toLowerCase()))

  const create = async () => {
    setBusy(true); setError('')
    try {
      const p = await api.createProject(name, description)
      setCreateOpen(false); setName(''); setDescription('')
      navigate(`/projects/${p.id}`)
    } catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="space-y-4 fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">My projects</h1>
          <p className="muted mt-1 text-sm">Each project holds uploaded layers, analysis sections and versions.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Plus size={15} /> New project</button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="panel flex min-w-[220px] flex-1 items-center gap-2 px-3 py-1.5">
          <Search size={14} className="muted" />
          <input className="w-full bg-transparent text-sm outline-none" placeholder="Search projects" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <button className={`btn text-xs ${showArchived ? 'btn-active' : ''}`} onClick={() => setShowArchived(v => !v)}>
          <Archive size={14} /> Archived ({archived.length})
        </button>
      </div>

      {loading ? <div className="flex items-center gap-2 p-6 text-sm muted"><Loader2 size={15} className="animate-spin" /> Loading…</div> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map(p => (
            <div key={p.id} className="panel flex flex-col p-4">
              <div className="flex items-start gap-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400"><MapPinned size={16} /></div>
                <div className="min-w-0 flex-1">
                  <button className="truncate text-left text-sm font-semibold hover:text-cyan-400" onClick={() => navigate(`/projects/${p.id}`)}>{p.name}</button>
                  <div className="muted line-clamp-2 text-[11px]">{p.description || 'No description'}</div>
                </div>
                <span className="badge text-[10px] capitalize">{p.role || 'owner'}</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                <div className="panel-2 p-2"><div className="muted">Sections</div><div className="font-semibold">{p.area_count ?? 0}</div></div>
                <div className="panel-2 p-2"><div className="muted">Area</div><div className="font-semibold">{fmtArea(p.total_area_sqm ?? 0)}</div></div>
                <div className="panel-2 p-2"><div className="muted">Layers</div><div className="font-semibold">{p.layer_count ?? 0}</div></div>
              </div>
              <div className="muted mt-2 text-[10px]">Updated {timeAgo(p.updated_at)}</div>
              <div className="mt-3 flex flex-wrap gap-1">
                <button className="btn flex-1 text-xs" onClick={() => navigate(`/projects/${p.id}`)}>Open</button>
                <button className="btn px-2" title="Duplicate" onClick={async () => { await api.duplicateProject(p.id); load() }}><Copy size={13} /></button>
                <button className="btn px-2" title={p.archived ? 'Restore' : 'Archive'} onClick={async () => { await api.updateProject(p.id, { archived: !p.archived }); load() }}>
                  {p.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
                </button>
                <button className="btn btn-danger px-2" title="Delete" onClick={async () => {
                  if (!confirm(`Delete project "${p.name}" with all layers and sections? This cannot be undone.`)) return
                  try { await api.deleteProject(p.id); load() } catch (err: any) { alert(err.message) }
                }}><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
          {list.length === 0 && (
            <div className="panel col-span-full p-8 text-center">
              <FolderKanban size={22} className="mx-auto muted" />
              <p className="mt-2 text-sm font-medium">{showArchived ? 'No archived projects' : 'No projects yet'}</p>
              <p className="muted mt-1 text-xs">Create a project to organize your map analysis.</p>
              {!showArchived && <button className="btn btn-primary mt-3" onClick={() => setCreateOpen(true)}>Create project</button>}
            </div>
          )}
        </div>
      )}

      {createOpen && (
        <Modal title="New project" onClose={() => setCreateOpen(false)}>
          <div className="space-y-3">
            <Field label="Project name">
              <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. North district land-use study" />
            </Field>
            <Field label="Description">
              <textarea className="textarea min-h-[80px]" value={description} onChange={e => setDescription(e.target.value)} placeholder="Purpose, region, data sources" />
            </Field>
            {error && <div className="text-xs text-rose-400">{error}</div>}
            <button className="btn btn-primary w-full" onClick={create} disabled={busy || !name.trim()}>
              {busy ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
