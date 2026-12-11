import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import type { Area, Project, Run } from './types'

const TOKEN_KEY = 'ma_token'

export const API_URL: string =
  (Constants.expoConfig?.extra as any)?.apiUrl ?? 'http://127.0.0.1:8000'

export async function getToken() { return AsyncStorage.getItem(TOKEN_KEY) }
export async function setToken(token: string | null) {
  if (token) await AsyncStorage.setItem(TOKEN_KEY, token)
  else await AsyncStorage.removeItem(TOKEN_KEY)
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getToken()
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) }
  if (token) headers.Authorization = `Bearer ${token}`
  if (init.body && !(init.body instanceof FormData)) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${API_URL}/api${path}`, { ...init, headers })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) throw new Error(data?.detail || `Request failed (${res.status})`)
  return data as T
}

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: any }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (email: string, name: string, password: string) =>
    request<{ token: string; user: any }>('/auth/register', { method: 'POST', body: JSON.stringify({ email, name, password }) }),
  me: () => request<any>('/auth/me'),
  projects: () => request<Project[]>('/projects'),
  project: (id: number) => request<Project>(`/projects/${id}`),
  areas: (id: number) => request<{ total: number; areas: Area[] }>(`/projects/${id}/areas?limit=2000`),
  analytics: (id: number) => request<any>(`/projects/${id}/analytics`),
  layers: (id: number) => request<any[]>(`/projects/${id}/layers?with_data=true`),
  runs: (id: number) => request<Run[]>(`/projects/${id}/runs`),
  analyze: (id: number, params: Record<string, any>) =>
    request<Run>(`/projects/${id}/analyze`, { method: 'POST', body: JSON.stringify(params) }),
  run: (runId: number) => request<Run>(`/runs/${runId}`),
  search: (id: number, q: string) => request<{ results: Area[] }>(`/projects/${id}/search?q=${encodeURIComponent(q)}`),
  updateArea: (areaId: number, data: Record<string, any>) =>
    request<Area>(`/areas/${areaId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  upload: async (projectId: number, file: { uri: string; name: string; mimeType?: string }) => {
    const form = new FormData()
    form.append('files', { uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' } as any)
    const token = await getToken()
    const res = await fetch(`${API_URL}/api/projects/${projectId}/uploads`, {
      method: 'POST', body: form, headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.detail || 'Upload failed')
    return data
  },
}
