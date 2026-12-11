import type {
  Analytics, Area, CompareResult, Layer, Project, Run, UploadRecord, User, Version,
} from './types'

const TOKEN_KEY = 'map_analyzer_token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string> | undefined) }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api${path}`, { ...options, headers })
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const data = await res.json()
      detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
    } catch { /* ignore */ }
    if (res.status === 401) setToken(null)
    throw new ApiError(detail, res.status)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const api = {
  register: (email: string, name: string, password: string) =>
    request<{ token: string; user: User }>('/auth/register', { method: 'POST', body: JSON.stringify({ email, name, password }) }),
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => request<User>('/auth/me'),
  updateMe: (data: { name?: string; theme?: 'dark' | 'light' }) =>
    request<User>('/auth/me', { method: 'PATCH', body: JSON.stringify(data) }),
  changePassword: (current_password: string, new_password: string) =>
    request('/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password, new_password }) }),
  forgotPassword: (email: string) =>
    request<{ detail: string; dev_token?: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token: string, password: string) =>
    request('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) }),
  audit: () => request<{ id: number; action: string; detail: string; project_id: number | null; created_at: string }[]>('/auth/audit'),

  projects: (archived = false) => request<Project[]>(`/projects?archived=${archived}`),
  project: (id: number) => request<Project>(`/projects/${id}`),
  createProject: (name: string, description = '') =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify({ name, description }) }),
  updateProject: (id: number, data: Partial<Project>) =>
    request<Project>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteProject: (id: number) => request(`/projects/${id}`, { method: 'DELETE' }),
  duplicateProject: (id: number) => request<Project>(`/projects/${id}/duplicate`, { method: 'POST' }),
  members: (id: number) => request<{ owner: { id: number; email: string }; members: { id: number; user_id: number; role: string; email: string }[] }>(`/projects/${id}/members`),
  addMember: (id: number, email: string, role: string) =>
    request(`/projects/${id}/members`, { method: 'POST', body: JSON.stringify({ email, role }) }),
  removeMember: (id: number, userId: number) => request(`/projects/${id}/members/${userId}`, { method: 'DELETE' }),

  uploads: (projectId: number) => request<UploadRecord[]>(`/projects/${projectId}/uploads`),
  deleteUpload: (projectId: number, uploadId: number) => request(`/projects/${projectId}/uploads/${uploadId}`, { method: 'DELETE' }),
  georeference: (projectId: number, layerId: number, bbox: number[]) =>
    request(`/projects/${projectId}/georeference`, { method: 'POST', body: JSON.stringify({ layer_id: layerId, bbox }) }),

  layers: (projectId: number, withData = false) => request<Layer[]>(`/projects/${projectId}/layers?with_data=${withData}`),
  updateLayer: (layerId: number, data: Partial<Layer>) =>
    request<Layer>(`/layers/${layerId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteLayer: (layerId: number) => request(`/layers/${layerId}`, { method: 'DELETE' }),
  addFeature: (layerId: number, feature: any) =>
    request(`/layers/${layerId}/features`, { method: 'POST', body: JSON.stringify(feature) }),
  deleteFeature: (layerId: number, index: number) =>
    request(`/layers/${layerId}/features/${index}`, { method: 'DELETE' }),
  createAnnotationLayer: (projectId: number, name: string, geomType: string) =>
    request<Layer>(`/projects/${projectId}/layers/annotation`, { method: 'POST', body: JSON.stringify({ name, geom_type: geomType }) }),

  areas: (projectId: number, params: Record<string, string | number | boolean> = {}) => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    return request<{ total: number; areas: Area[] }>(`/projects/${projectId}/areas?${q}`)
  },
  area: (id: number) => request<Area>(`/areas/${id}`),
  updateArea: (id: number, data: Record<string, any>) =>
    request<Area>(`/areas/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteArea: (id: number) => request(`/areas/${id}`, { method: 'DELETE' }),
  createArea: (projectId: number, data: { geometry: any; name?: string; category?: string; notes?: string }) =>
    request<Area>(`/projects/${projectId}/areas`, { method: 'POST', body: JSON.stringify(data) }),
  mergeAreas: (projectId: number, areaIds: number[], name?: string, category?: string) =>
    request<Area>(`/projects/${projectId}/areas/merge`, { method: 'POST', body: JSON.stringify({ area_ids: areaIds, name, category }) }),
  splitArea: (areaId: number, geometry: any) =>
    request<{ areas: Area[] }>(`/areas/${areaId}/split`, { method: 'POST', body: JSON.stringify({ geometry }) }),

  analyze: (projectId: number, params: Record<string, any>) =>
    request<Run>(`/projects/${projectId}/analyze`, { method: 'POST', body: JSON.stringify(params) }),
  runs: (projectId: number) => request<Run[]>(`/projects/${projectId}/runs`),
  run: (runId: number) => request<Run>(`/runs/${runId}`),
  cancelRun: (runId: number) => request(`/runs/${runId}/cancel`, { method: 'POST' }),

  analytics: (projectId: number, params: Record<string, string> = {}) => {
    const q = new URLSearchParams(params)
    return request<Analytics>(`/projects/${projectId}/analytics?${q}`)
  },
  search: (projectId: number, params: Record<string, string | number>) => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    return request<{ count: number; results: Area[] }>(`/projects/${projectId}/search?${q}`)
  },
  recommendations: (projectId: number) =>
    request<{ suggestions: any[]; disclaimer: string }>(`/projects/${projectId}/recommendations`),
  report: (projectId: number) => request<any>(`/projects/${projectId}/report`),
  versions: (projectId: number) => request<Version[]>(`/projects/${projectId}/versions`),
  createVersion: (projectId: number, label: string) =>
    request(`/projects/${projectId}/versions`, { method: 'POST', body: JSON.stringify({ label }) }),
  restoreVersion: (projectId: number, versionId: number) =>
    request(`/projects/${projectId}/versions/restore`, { method: 'POST', body: JSON.stringify({ version_id: versionId }) }),
  compareVersion: (projectId: number, versionId: number) =>
    request<any>(`/projects/${projectId}/versions/${versionId}/compare`),
  compare: (projectIds: number[]) => request<CompareResult>('/compare', { method: 'POST', body: JSON.stringify({ project_ids: projectIds }) }),
  projectAudit: (projectId: number) => request<any[]>(`/projects/${projectId}/audit`),

  exportProject: async (projectId: number, body: Record<string, any>) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(`/api/projects/${projectId}/export`, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Export failed' }))
      throw new ApiError(typeof err.detail === 'string' ? err.detail : 'Export failed', res.status)
    }
    const blob = await res.blob()
    const disposition = res.headers.get('Content-Disposition') || ''
    const match = disposition.match(/filename="([^"]+)"/)
    const filename = match?.[1] || `map_analyzer_export`
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  },
}
