import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, setToken, getToken } from '../lib/api'
import type { User } from '../lib/types'

interface AuthState {
  user: User | null
  loading: boolean
  theme: 'dark' | 'light'
  login: (email: string, password: string) => Promise<void>
  register: (email: string, name: string, password: string) => Promise<void>
  logout: () => void
  refresh: () => Promise<void>
  setTheme: (t: 'dark' | 'light') => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [theme, setThemeState] = useState<'dark' | 'light'>((localStorage.getItem('ma_theme') as 'dark' | 'light') || 'dark')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('ma_theme', theme)
  }, [theme])

  const refresh = useCallback(async () => {
    if (!getToken()) { setUser(null); setLoading(false); return }
    try {
      const me = await api.me()
      setUser(me)
      if (me.theme) setThemeState(me.theme)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const login = async (email: string, password: string) => {
    const res = await api.login(email, password)
    setToken(res.token)
    setUser(res.user)
    if (res.user.theme) setThemeState(res.user.theme)
  }
  const register = async (email: string, name: string, password: string) => {
    const res = await api.register(email, name, password)
    setToken(res.token)
    setUser(res.user)
  }
  const logout = () => { setToken(null); setUser(null) }
  const setTheme = (t: 'dark' | 'light') => {
    setThemeState(t)
    api.updateMe({ theme: t }).catch(() => undefined)
  }

  return (
    <AuthContext.Provider value={{ user, loading, theme, login, register, logout, refresh, setTheme }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
