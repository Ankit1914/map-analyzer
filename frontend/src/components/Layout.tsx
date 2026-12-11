import { useEffect, useState } from 'react'
import { NavLink, useNavigate, useLocation } from 'react-router-dom'
import {
  LayoutDashboard, FolderKanban, UploadCloud, Map as MapIcon, Layers3, ChartPie,
  FileText, Settings, UserRound, LogOut, Moon, Sun, Menu, X, ChevronDown, ExternalLink,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import type { Project } from '../lib/types'

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/projects', label: 'My Projects', icon: FolderKanban },
  { to: '/upload', label: 'Upload Map', icon: UploadCloud },
  { to: '/workspace', label: 'Map Analyzer', icon: MapIcon },
  { to: '/segmentation', label: 'Area Segmentation', icon: Layers3 },
  { to: '/layers', label: 'GIS Layers', icon: Layers3 },
  { to: '/analytics', label: 'Analytics', icon: ChartPie },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/profile', label: 'User Profile', icon: UserRound },
]

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout, theme, setTheme } = useAuth()
  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [picker, setPicker] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    api.projects().then(setProjects).catch(() => undefined)
  }, [location.pathname])

  useEffect(() => { setOpen(false); setPicker(false) }, [location.pathname])

  const recent = projects.slice(0, 6)

  return (
    <div className="flex h-screen w-full overflow-hidden" style={{ background: 'var(--bg)' }}>
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[248px] flex-col border-r p-4 transition-transform lg:static lg:flex lg:translate-x-0 ${open ? 'flex translate-x-0' : '-translate-x-full'} ${open ? '' : 'hidden lg:flex'}`}
        style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
      >
        <div className="flex items-center gap-2.5 px-2 pb-5 pt-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-900" style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-2))' }}>
            <MapIcon size={18} strokeWidth={2.4} />
          </div>
          <div>
            <div className="text-[15px] font-semibold leading-tight">Map Analyzer</div>
            <div className="text-[10px] uppercase tracking-wider muted">GIS intelligence</div>
          </div>
          <button className="ml-auto lg:hidden" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>

        <button className="btn justify-between" onClick={() => setPicker(p => !p)}>
          <span className="truncate text-xs">{recent.find(p => location.pathname.includes(`/projects/${p.id}`))?.name || 'Select project'}</span>
          <ChevronDown size={14} />
        </button>
        {picker && (
          <div className="panel-2 mt-2 max-h-56 overflow-auto p-1 text-sm fade-in">
            {recent.length === 0 && <div className="p-2 text-xs muted">No projects yet</div>}
            {recent.map(p => (
              <button key={p.id} className="block w-full truncate rounded-lg px-2 py-2 text-left text-xs hover:bg-black/5 dark:hover:bg-white/5"
                onClick={() => navigate(`/projects/${p.id}`)}>
                {p.name}
              </button>
            ))}
          </div>
        )}

        <nav className="mt-5 flex-1 space-y-1 overflow-y-auto pr-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={!['/workspace', '/segmentation', '/layers', '/projects'].includes(to)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={16} /> {label}
            </NavLink>
          ))}
          <a href="/api/docs" target="_blank" rel="noreferrer" className="nav-item">
            <ExternalLink size={16} /> API docs
          </a>
        </nav>

        <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
          <div className="flex items-center gap-2 px-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-cyan-500/15 text-xs font-semibold text-cyan-400">
              {(user?.name || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">{user?.name}</div>
              <div className="truncate text-[10px] muted">{user?.email}</div>
            </div>
            <button className="btn btn-ghost px-2 py-1" title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button className="btn btn-ghost px-2 py-1" title="Log out" onClick={() => { logout(); navigate('/login') }}>
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-3 border-b px-4 lg:px-6" style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}>
          <button className="btn btn-ghost px-2 lg:hidden" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{NAV.find(n => location.pathname.startsWith(n.to))?.label || 'Map Analyzer'}</div>
            <div className="hidden text-[11px] muted sm:block">AI-powered geo-spatial analysis platform</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="badge hidden sm:inline-flex" style={{ color: 'var(--muted)' }}>
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> API connected
            </span>
            <button className="btn btn-primary text-xs" onClick={() => navigate('/upload')}>
              <UploadCloud size={14} /> Upload
            </button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">{children}</main>
      </div>
    </div>
  )
}
