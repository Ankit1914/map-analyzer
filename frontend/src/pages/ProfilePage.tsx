import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut, Save, Loader2, FolderKanban, Share2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'

export function ProfilePage() {
  const { user, refresh, logout } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState(user?.name || '')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { setName(user?.name || '') }, [user?.name])

  return (
    <div className="mx-auto max-w-3xl space-y-4 fade-in">
      <div>
        <h1 className="text-xl font-semibold">User profile</h1>
        <p className="muted mt-1 text-sm">Account details and project access.</p>
      </div>

      <div className="panel p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 text-lg font-semibold text-cyan-400">
            {(user?.name || 'U').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div className="text-base font-semibold">{user?.name}</div>
            <div className="muted text-xs">{user?.email} · <span className="capitalize">{user?.role}</span></div>
          </div>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <div className="panel-2 flex items-center gap-2 p-3">
            <FolderKanban size={16} className="text-cyan-400" />
            <div><div className="muted text-[10px] uppercase">Owned projects</div><div className="text-sm font-semibold">{user?.projects_owned ?? 0}</div></div>
          </div>
          <div className="panel-2 flex items-center gap-2 p-3">
            <Share2 size={16} className="text-cyan-400" />
            <div><div className="muted text-[10px] uppercase">Shared with me</div><div className="text-sm font-semibold">{user?.projects_shared ?? 0}</div></div>
          </div>
        </div>

        <div className="mt-5 space-y-2">
          <label className="block text-xs muted">Display name
            <input className="input mt-1" value={name} onChange={e => setName(e.target.value)} />
          </label>
          <button className="btn btn-primary text-xs" disabled={busy || name === user?.name}
            onClick={async () => {
              setBusy(true); setError(''); setMsg('')
              try { await api.updateMe({ name }); await refresh(); setMsg('Profile updated') }
              catch (err: any) { setError(err.message) }
              finally { setBusy(false) }
            }}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save profile</button>
          {msg && <div className="text-xs text-emerald-400">{msg}</div>}
          {error && <div className="text-xs text-rose-400">{error}</div>}
        </div>
      </div>

      <div className="panel p-5">
        <div className="card-title">Session</div>
        <p className="muted mt-1 text-xs">Log out on this device. Your projects and files stay on the server.</p>
        <button className="btn btn-danger mt-3 text-xs" onClick={() => { logout(); navigate('/login') }}><LogOut size={13} /> Log out</button>
      </div>

      <div className="panel p-5">
        <div className="card-title">Account roles</div>
        <ul className="muted mt-1 list-inside list-disc text-[11px] space-y-0.5">
          <li><b>Admin</b> — full access, can delete projects and read audit logs.</li>
          <li><b>Analyst</b> — creates projects, uploads data, runs analyses, edits and exports.</li>
          <li><b>Viewer</b> — read-only access to shared projects.</li>
        </ul>
      </div>
    </div>
  )
}
