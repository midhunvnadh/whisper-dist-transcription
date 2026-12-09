import type { DashboardState, JobFilePage, NodeState, RecordingStatus } from '../types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.detail ?? body?.error ?? `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  state: () => request<DashboardState>('/api/state'),
  addNode: (input: { name: string; url: string }) =>
    request<NodeState>('/api/nodes', { method: 'POST', body: JSON.stringify(input) }),
  checkNode: (id: string) =>
    request<NodeState>(`/api/nodes/${encodeURIComponent(id)}/health`, { method: 'POST' }),
  removeNode: (id: string) =>
    request<void>(`/api/nodes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  startJob: () => request<DashboardState['job']>('/api/jobs', { method: 'POST' }),
  stopJob: (id: string) =>
    request<DashboardState['job']>(`/api/jobs/${encodeURIComponent(id)}/stop`, { method: 'POST' }),
  resumeJob: (id: string) =>
    request<DashboardState['job']>(`/api/jobs/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
  jobFiles: (id: string, options: { offset: number; limit: number; status?: RecordingStatus; search?: string }) => {
    const query = new URLSearchParams({ offset: String(options.offset), limit: String(options.limit) })
    if (options.status) query.set('status', options.status)
    if (options.search) query.set('search', options.search)
    return request<JobFilePage>(`/api/jobs/${encodeURIComponent(id)}/files?${query}`)
  },
}
