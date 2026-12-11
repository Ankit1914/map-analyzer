import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Map as MapIcon, Loader2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import { Modal } from '../components/ui'

export function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetMsg, setResetMsg] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { await login(email, password); navigate('/dashboard') }
    catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4" style={{ background: 'var(--bg)' }}>
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border md:grid-cols-2" style={{ borderColor: 'var(--line)', background: 'var(--panel)' }}>
        <div className="hidden flex-col justify-between p-8 md:flex" style={{ background: 'linear-gradient(160deg, #0b1420, #102a43 60%, #0e7490)' }}>
          <div className="flex items-center gap-2 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400 text-slate-900"><MapIcon size={18} /></div>
            <div>
              <div className="text-sm font-semibold">Map Analyzer</div>
              <div className="text-[10px] uppercase tracking-widest text-cyan-200/70">GIS intelligence</div>
            </div>
          </div>
          <div className="text-white">
            <h1 className="text-2xl font-semibold leading-snug">Turn map files into<br />clear land-use insight.</h1>
            <p className="mt-3 text-sm text-cyan-100/70">Upload SHP, GeoJSON, KML, GeoPackage, GeoTIFF or scans. Detect roads, split blocks, classify land use with honest confidence, edit boundaries and export analysis.</p>
            <div className="mt-6 grid grid-cols-3 gap-3 text-center text-[11px] text-cyan-100/70">
              {['Road network', 'Area segmentation', 'PDF / GIS export'].map(t => (
                <div key={t} className="rounded-xl border border-white/10 bg-white/5 py-2">{t}</div>
              ))}
            </div>
          </div>
          <p className="text-[10px] text-cyan-100/40">AI-assisted estimates are separated from verified geographic facts.</p>
        </div>
        <div className="p-7">
          <h2 className="text-lg font-semibold">Sign in</h2>
          <p className="muted mt-1 text-xs">Use your account to open your projects and maps.</p>
          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="block text-xs muted">Email
              <input className="input mt-1" type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
            </label>
            <label className="block text-xs muted">Password
              <input className="input mt-1" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" />
            </label>
            {error && <div className="text-xs text-rose-400">{error}</div>}
            <button className="btn btn-primary w-full" disabled={busy}>
              {busy && <Loader2 size={14} className="animate-spin" />} Sign in
            </button>
          </form>
          <div className="mt-4 flex items-center justify-between text-xs">
            <Link to="/register" className="text-cyan-400">Create an account</Link>
            <button className="muted" onClick={() => setForgot(true)}>Forgot password?</button>
          </div>
          <p className="muted mt-6 text-[11px]">First account created becomes the administrator. All analysis runs on this server; your files stay in local storage.</p>
        </div>
      </div>

      {forgot && (
        <Modal title="Reset password" onClose={() => setForgot(false)}>
          <div className="space-y-3 text-xs">
            <p className="muted">Enter your email. The server creates a one-time token. Email delivery is not configured, so ask the administrator to read the token from the server log, or use the dev token when it is returned.</p>
            <input className="input" placeholder="you@example.com" value={resetEmail} onChange={e => setResetEmail(e.target.value)} />
            <button className="btn btn-primary w-full" onClick={async () => {
              try { const res = await api.forgotPassword(resetEmail); setResetMsg(res.dev_token || res.detail) }
              catch (err: any) { setResetMsg(err.message) }
            }}>Request reset token</button>
            {resetMsg && <div className="panel-2 break-all p-2 text-[11px]">{resetMsg}</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}

export function Register() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { await register(email, name, password); navigate('/dashboard') }
    catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-md rounded-3xl border p-7" style={{ borderColor: 'var(--line)', background: 'var(--panel)' }}>
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-400 text-slate-900"><MapIcon size={18} /></div>
          <div>
            <div className="text-sm font-semibold">Map Analyzer</div>
            <div className="text-[10px] uppercase tracking-widest muted">Create account</div>
          </div>
        </div>
        <form onSubmit={submit} className="mt-5 space-y-3">
          <label className="block text-xs muted">Full name
            <input className="input mt-1" value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
          </label>
          <label className="block text-xs muted">Email
            <input className="input mt-1" type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <label className="block text-xs muted">Password (8+ characters)
            <input className="input mt-1" type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
          </label>
          {error && <div className="text-xs text-rose-400">{error}</div>}
          <button className="btn btn-primary w-full" disabled={busy}>
            {busy && <Loader2 size={14} className="animate-spin" />} Create account
          </button>
        </form>
        <p className="muted mt-4 text-center text-xs">Already registered? <Link to="/login" className="text-cyan-400">Sign in</Link></p>
      </div>
    </div>
  )
}
