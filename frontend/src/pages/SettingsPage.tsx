import { useEffect, useState } from 'react'
import { Moon, Sun, KeyRound, Server, Loader2, Shield } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import { timeAgo } from '../lib/categories'

export function SettingsPage() {
  const { user, theme, setTheme } = useAuth()
  const [formats, setFormats] = useState<any>(null)
  const [health, setHealth] = useState<any>(null)
  const [audit, setAudit] = useState<any[]>([])
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch('/api/formats').then(r => r.json()).then(setFormats).catch(() => undefined)
    fetch('/api/health').then(r => r.json()).then(setHealth).catch(() => undefined)
    api.audit().then(setAudit).catch(() => undefined)
  }, [])

  return (
    <div className="space-y-4 fade-in">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="muted mt-1 text-sm">Appearance, account security and platform information.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <div className="card-title">Appearance</div>
          <div className="mt-2 flex gap-2">
            <button className={`btn flex-1 text-xs ${theme === 'dark' ? 'btn-active' : ''}`} onClick={() => setTheme('dark')}><Moon size={13} /> Dark</button>
            <button className={`btn flex-1 text-xs ${theme === 'light' ? 'btn-active' : ''}`} onClick={() => setTheme('light')}><Sun size={13} /> Light</button>
          </div>
          <p className="muted mt-2 text-[11px]">The theme is saved to your account and applied on all devices.</p>

          <div className="card-title mt-5">Account</div>
          <div className="mt-2 space-y-1 text-xs">
            <div className="flex justify-between"><span className="muted">Name</span><span>{user?.name}</span></div>
            <div className="flex justify-between"><span className="muted">Email</span><span>{user?.email}</span></div>
            <div className="flex justify-between"><span className="muted">Role</span><span className="capitalize">{user?.role}</span></div>
          </div>
        </div>

        <div className="panel p-4">
          <div className="card-title flex items-center gap-1.5"><KeyRound size={13} /> Change password</div>
          <div className="mt-2 space-y-2">
            <input className="input" type="password" placeholder="Current password" value={current} onChange={e => setCurrent(e.target.value)} />
            <input className="input" type="password" placeholder="New password (8+ characters)" value={next} onChange={e => setNext(e.target.value)} />
            <button className="btn btn-primary w-full text-xs" disabled={busy || next.length < 8}
              onClick={async () => {
                setBusy(true); setMsg(''); setErr('')
                try { await api.changePassword(current, next); setMsg('Password updated'); setCurrent(''); setNext('') }
                catch (err: any) { setErr(err.message) }
                finally { setBusy(false) }
              }}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Shield size={13} />} Update password</button>
            {msg && <div className="text-xs text-emerald-400">{msg}</div>}
            {err && <div className="text-xs text-rose-400">{err}</div>}
          </div>
        </div>

        <div className="panel p-4">
          <div className="card-title flex items-center gap-1.5"><Server size={13} /> Platform status</div>
          {health ? (
            <div className="mt-2 space-y-1 text-[11px]">
              <div className="flex justify-between"><span className="muted">Service</span><span>{health.service} v{health.version}</span></div>
              <div className="flex justify-between"><span className="muted">Max upload</span><span>{health.max_upload_mb} MB</span></div>
              <div className="flex justify-between"><span className="muted">OSM enrichment</span><span>{health.osm_enabled ? 'enabled' : 'disabled'}</span></div>
              <div className="flex justify-between"><span className="muted">ML segmentation service</span><span>{health.segmentation_service ? 'configured' : 'not configured (heuristics only)'}</span></div>
              <div className="flex justify-between gap-2"><span className="muted">Overpass endpoint</span><span className="truncate">{health.osm_endpoint}</span></div>
            </div>
          ) : <div className="muted mt-2 text-xs">Status unavailable</div>}
          <div className="mt-3">
            <div className="card-title">Supported formats</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {(formats?.formats || []).map((f: any) => (
                <span key={f.ext} className="badge text-[10px]" title={f.label}>{f.ext.toUpperCase()}</span>
              ))}
            </div>
          </div>
          <p className="muted mt-2 text-[10px]">Georeferencing is required for plain images and PDF maps before spatial analysis.</p>
        </div>

        <div className="panel p-4">
          <div className="card-title">Recent account activity</div>
          <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
            {audit.length === 0 && <div className="muted text-xs">No activity yet.</div>}
            {audit.map(a => (
              <div key={a.id} className="text-[11px]">
                <div className="flex justify-between gap-2"><span className="font-medium">{a.action}</span><span className="muted">{timeAgo(a.created_at)}</span></div>
                <div className="muted truncate">{a.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="panel p-4">
        <div className="card-title">Security notes</div>
        <ul className="muted mt-1 list-inside list-disc text-[11px] space-y-0.5">
          <li>Passwords use PBKDF2-HMAC-SHA256 with a random salt.</li>
          <li>API tokens are signed with HMAC and expire after 7 days.</li>
          <li>Project access is checked on every request; viewers cannot modify data.</li>
          <li>Uploaded files stay in the server storage folder; database and storage are outside the web root.</li>
        </ul>
      </div>
    </div>
  )
}
