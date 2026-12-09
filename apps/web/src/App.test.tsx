import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { api } from './lib/api'
import type { DashboardState } from './types'

vi.mock('./lib/api', () => ({
  api: {
    state: vi.fn(),
    addNode: vi.fn(),
    checkNode: vi.fn(),
    removeNode: vi.fn(),
    startJob: vi.fn(),
    stopJob: vi.fn(),
    resumeJob: vi.fn(),
    jobFiles: vi.fn(),
  },
}))

class MockEventSource {
  static latest: MockEventSource | undefined
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  listeners: Record<string, (event: MessageEvent) => void> = {}
  close = vi.fn()

  constructor() {
    MockEventSource.latest = this
  }

  addEventListener(name: string, listener: (event: MessageEvent) => void) {
    this.listeners[name] = listener
  }
}

const initialState: DashboardState = {
  recordings_dir: '/recordings',
  last_job_error: null,
  nodes: [{
    id: 'node-1', name: 'Studio', url: 'http://studio.local:8000', available: true,
    capacity: 2, active: 1, last_checked: 1_800_000_000, error: null,
    system: {
      cpu: { percent: 22 },
      memory: { percent: 48, total_bytes: 16 * 1024 ** 3, used_bytes: 8 * 1024 ** 3 },
      disk: { percent: 67 },
      gpu: { memory_active_bytes: 1024 ** 3, utilization_percent: null },
      workers: { configured: 2, busy: 1 },
    },
  }],
  job: {
    id: 'batch-12345678', status: 'running', created_at: 1_800_000_000, completed_at: null,
    total: 2, processed: 1, remaining: 1,
    counts: { queued: 0, running: 1, completed: 1, skipped: 0, failed: 0 },
  },
}

const initialFiles = [
  { id: 'first.m4a', name: 'first.m4a', status: 'completed' as const, progress: 100, stage: 'Completed', node_id: 'node-1', node_name: 'Studio', error: null },
  { id: 'second.m4a', name: 'second.m4a', status: 'running' as const, progress: 43, stage: 'Transcribing', node_id: 'node-1', node_name: 'Studio', error: null },
]

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>)
}

describe('control room', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('EventSource', MockEventSource)
    vi.mocked(api.state).mockResolvedValue(initialState)
    vi.mocked(api.addNode).mockResolvedValue({ ...initialState.nodes[0], id: 'node-2', name: 'Render Mac' })
    vi.mocked(api.checkNode).mockResolvedValue(initialState.nodes[0])
    vi.mocked(api.removeNode).mockResolvedValue(undefined)
    vi.mocked(api.startJob).mockResolvedValue(initialState.job)
    vi.mocked(api.stopJob).mockResolvedValue(initialState.job)
    vi.mocked(api.resumeJob).mockResolvedValue(initialState.job)
    vi.mocked(api.jobFiles).mockImplementation(async (_jobId, options) => {
      const filtered = initialFiles.filter((file) =>
        (!options.status || file.status === options.status)
        && (!options.search || file.name.toLowerCase().includes(options.search.toLowerCase())),
      )
      return {
        files: filtered.slice(options.offset, options.offset + options.limit),
        total: filtered.length,
        offset: options.offset,
        limit: options.limit,
      }
    })
  })

  it('shows batch progress, resource metrics, and the active file', async () => {
    renderApp()
    expect(await screen.findByText('second.m4a')).toBeInTheDocument()
    expect(screen.getByText('Files processed')).toBeInTheDocument()
    expect(screen.getByText('22%')).toBeInTheDocument()
    expect(screen.getByText('MLX active')).toBeInTheDocument()
    expect(screen.getByText('Transcribing')).toBeInTheDocument()
  })

  it('adds a backend from the node form', async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByRole('heading', { name: 'Studio' })
    await user.click(screen.getByRole('button', { name: /add node/i }))
    await user.type(screen.getByLabelText('Display name'), 'Render Mac')
    await user.type(screen.getByLabelText('Base URL'), 'http://render.local:8000')
    await user.click(screen.getByRole('button', { name: /add and check/i }))
    await waitFor(() => {
      expect(api.addNode).toHaveBeenCalled()
      expect(vi.mocked(api.addNode).mock.calls[0][0]).toEqual({ name: 'Render Mac', url: 'http://render.local:8000' })
    })
  })

  it('filters recordings with the status tabs', async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByText('second.m4a')
    await user.click(screen.getByRole('tab', { name: /In progress/ }))
    expect(screen.getByText('second.m4a')).toBeInTheDocument()
    expect(screen.queryByText('first.m4a')).not.toBeInTheDocument()
  })

  it('asks for confirmation before removing a node', async () => {
    const user = userEvent.setup()
    vi.mocked(api.state).mockResolvedValue({ ...initialState, nodes: [{ ...initialState.nodes[0], active: 0 }] })
    renderApp()
    await screen.findByRole('heading', { name: 'Studio' })
    await user.click(screen.getByRole('button', { name: 'Remove Studio' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Remove this backend?')
    await user.click(screen.getByRole('button', { name: 'Remove backend' }))
    await waitFor(() => expect(api.removeNode).toHaveBeenCalledWith('node-1', expect.anything()))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('applies live server-sent dashboard snapshots', async () => {
    renderApp()
    await screen.findByText('second.m4a')
    const updated = { ...initialState, job: { ...initialState.job!, processed: 2, remaining: 0 } }
    MockEventSource.latest!.listeners.state({ data: JSON.stringify(updated) } as MessageEvent)
    await waitFor(() => expect(screen.getByText('2 of 2 files processed')).toBeInTheDocument())
  })
})
