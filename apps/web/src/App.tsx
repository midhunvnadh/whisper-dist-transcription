import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Activity, Check, CircleHelp, Cloud, FolderOpen, HardDrive, Layers3, Plus, Radio, ScanLine, Server, X } from 'lucide-react'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { FilesTable } from './components/FilesTable'
import { AddNodeDialog } from './components/AddNodeDialog'
import { ConfirmDialog } from './components/ConfirmDialog'
import { FileStatusTabs } from './components/FileStatusTabs'
import { NodeCard } from './components/NodeCard'
import { api } from './lib/api'
import { useDashboard } from './lib/useDashboard'
import { JOB_FILES_PAGE_SIZE, useJobFiles } from './lib/useJobFiles'
import type { DashboardState, NodeState, RecordingStatus, SystemUsage } from './types'

function useAction<TVariables, TData>(action: (value: TVariables) => Promise<TData>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: (result) => {
      if (result && typeof result === 'object' && 'nodes' in result) {
        queryClient.setQueryData<DashboardState>(['dashboard'], result as unknown as DashboardState)
      } else {
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      }
    },
  })
}

function averageMetric(nodes: NodeState[], key: 'cpu' | 'memory') {
  const values = nodes.map((node) => {
    const system = node.system as SystemUsage | null
    return key === 'cpu' ? system?.cpu?.percent : system?.memory?.percent
  }).filter((value): value is number => typeof value === 'number')
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

export default function App() {
  const { data, isLoading, isError, connected } = useDashboard()
  const [showAddNode, setShowAddNode] = useState(false)
  const [filter, setFilter] = useState<'all' | RecordingStatus>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [filePage, setFilePage] = useState(0)
  const [notice, setNotice] = useState('')
  const [nodeToRemove, setNodeToRemove] = useState<NodeState | null>(null)

  const addNode = useAction(api.addNode)
  const checkNode = useAction(api.checkNode)
  const removeNode = useAction(api.removeNode)
  const startJob = useAction<void, DashboardState['job']>(() => api.startJob())
  const stopJob = useAction(api.stopJob)
  const resumeJob = useAction(api.resumeJob)

  const state = data ?? { nodes: [], job: null, recordings_dir: '', last_job_error: null }
  const job = state.job
  const requestedStatus = filter === 'all' ? undefined : filter
  const fileList = useJobFiles(job?.id, requestedStatus, debouncedSearch, filePage)
  const files = fileList.data?.files ?? []
  const matchingFileCount = fileList.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(matchingFileCount / JOB_FILES_PAGE_SIZE))
  const currentFilePage = Math.min(filePage, pageCount - 1)
  const activeNodes = state.nodes.filter((node) => node.available).length
  const completion = job?.total ? job.processed / job.total * 100 : 0
  const chartData = state.nodes.map((node) => ({
    name: node.name,
    cpu: node.system?.cpu?.percent ?? 0,
    memory: node.system?.memory?.percent ?? 0,
  }))
  const actionError = [addNode.error, checkNode.error, removeNode.error, startJob.error, stopJob.error, resumeJob.error]
    .find(Boolean)?.message

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setFilePage(0)
  }, [job?.id, filter, debouncedSearch])

  useEffect(() => {
    if (currentFilePage !== filePage) setFilePage(currentFilePage)
  }, [currentFilePage, filePage])

  async function submitNode(name: string, url: string) {
    try {
      await addNode.mutateAsync({ name, url })
      setShowAddNode(false)
      setNotice('Backend added and health checked.')
      window.setTimeout(() => setNotice(''), 3500)
    } catch {
      // The mutation error is shown beside the form.
    }
  }

  async function startBatch() {
    try {
      await startJob.mutateAsync(undefined)
      setNotice('Batch started.')
      window.setTimeout(() => setNotice(''), 3500)
    } catch {
      // The mutation error is shown in the dashboard banner.
    }
  }

  async function confirmRemoveNode() {
    if (!nodeToRemove) return
    try {
      await removeNode.mutateAsync(nodeToRemove.id)
      setNodeToRemove(null)
    } catch {
      // The mutation error is shown in the dashboard banner.
    }
  }

  function onCheckNode(id: string) {
    void checkNode.mutateAsync(id).catch(() => undefined)
  }

  if (isLoading && !data) return <div className="screen-loading"><div className="loading-mark"><Activity /></div><p>Connecting to transcription control…</p></div>

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Whisper Control Room home">
          <div className="brand-mark"><ScanLine size={21} strokeWidth={2.1} /></div>
          <span>whisper<span className="brand-light">.room</span></span>
        </a>
        <div className="topbar-right">
          <div className={`connection-state ${connected ? 'connection-state--live' : ''}`}><span />{connected ? 'Live updates' : 'Reconnecting'}</div>
          <button className="help-button" aria-label="API documentation" onClick={() => window.open('/docs', '_blank', 'noopener,noreferrer')}><CircleHelp size={18} /></button>
          <div className="avatar">W</div>
        </div>
      </header>

      <div className="page-content" id="top">
        <section className="welcome-row">
          <div>
            <div className="eyebrow"><span className="eyebrow-line" />TRANSCRIPTION OPERATIONS</div>
            <h1>Control room<span className="title-period">.</span></h1>
            <p className="welcome-copy">Your distributed Whisper fleet, at a glance.</p>
          </div>
          <div className="welcome-actions">
            {job?.status === 'running' || job?.status === 'stopping' ? (
              <button className="button button--quiet" disabled={job.status === 'stopping'} onClick={() => void stopJob.mutateAsync(job.id).catch(() => undefined)}>
                <span className="button-stop" />{job.status === 'stopping' ? 'Stopping after active files' : 'Pause batch'}
              </button>
            ) : job?.status === 'paused' ? (
              <>
                <button className="button button--primary" onClick={() => void resumeJob.mutateAsync(job.id).catch(() => undefined)}><Radio size={16} />Resume batch</button>
                <button className="button button--quiet" onClick={startBatch}><Plus size={16} />New batch</button>
              </>
            ) : (
              <button className="button button--primary" onClick={startBatch} disabled={startJob.isPending || state.nodes.length === 0}>
                <Radio size={16} />{startJob.isPending ? 'Starting…' : 'Start transcription'}
              </button>
            )}
          </div>
        </section>

        {(isError || actionError || state.last_job_error) && <div className="alert-banner"><CircleHelp size={17} />{actionError ?? state.last_job_error ?? 'Could not connect to the control API.'}</div>}
        {notice && <div className="notice-banner"><Check size={16} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}

        <section className="summary-grid" aria-label="Batch summary">
          <SummaryCard label="Files processed" value={job?.processed ?? 0} sub={`${job?.counts.completed ?? 0} completed · ${job?.counts.skipped ?? 0} skipped`} icon={<Check size={17} />} tone="green" />
          <SummaryCard label="Remaining" value={job?.remaining ?? '—'} sub={job?.counts.running ? `${job.counts.running} in progress` : 'Queued for processing'} icon={<Layers3 size={17} />} tone="blue" />
          <SummaryCard label="Healthy nodes" value={`${activeNodes}/${state.nodes.length}`} sub="Auto checked every 5 seconds" icon={<Server size={17} />} tone="purple" />
          <SummaryCard label="Failed files" value={job?.counts.failed ?? 0} sub={job?.status === 'failed' ? 'Batch stopped unexpectedly' : 'Retries on node outages'} icon={<Activity size={17} />} tone="amber" />
        </section>

        <section className="panel progress-panel">
          <div className="panel-heading progress-heading">
            <div><div className="section-kicker">CURRENT BATCH</div><h2>{job ? `Batch ${job.id.slice(0, 8)}` : 'Batch progress'}</h2></div>
            <span className={`job-state job-state--${job?.status ?? 'idle'}`}><span />{job?.status ?? 'Ready'}</span>
          </div>
          <div className="overall-progress">
            <div className="overall-progress__labels"><span>{job ? `${job.processed} of ${job.total} files processed` : 'Start a batch to begin processing'}</span><strong>{Math.round(completion)}%</strong></div>
            <div className="overall-progress__track"><span style={{ width: `${completion}%` }} /></div>
          </div>
          <div className="progress-footer">
            <div className="folder-path"><FolderOpen size={15} /><span>{state.recordings_dir || 'Recording folder not configured'}</span></div>
            <div className="progress-legend"><span><i className="legend-dot legend-dot--done" />{job?.counts.completed ?? 0} done</span><span><i className="legend-dot legend-dot--active" />{job?.counts.running ?? 0} active</span><span><i className="legend-dot legend-dot--queued" />{job?.remaining ?? 0} remaining</span></div>
          </div>
        </section>

        <section className="content-grid">
          <div className="panel nodes-panel">
            <div className="panel-heading">
              <div><div className="section-kicker">COMPUTE FLEET</div><h2>Transcription nodes <span className="count-badge">{state.nodes.length}</span></h2></div>
              <button className="button button--outline button--small" onClick={() => setShowAddNode(true)}><Plus size={15} />Add node</button>
            </div>
            {state.nodes.length ? <div className="nodes-list">{state.nodes.map((node) => <NodeCard key={node.id} node={node} checking={checkNode.isPending && checkNode.variables === node.id} onCheck={onCheckNode} onRemove={setNodeToRemove} />)}</div> : (
              <div className="empty-state empty-state--compact"><div className="empty-icon"><Cloud /></div><h3>No nodes connected</h3><p>Add a backend URL to begin monitoring your Whisper fleet.</p><button className="button button--primary button--small" onClick={() => setShowAddNode(true)}><Plus size={15} />Add first node</button></div>
            )}
          </div>

          <aside className="panel resource-panel">
            <div className="panel-heading"><div><div className="section-kicker">LIVE TELEMETRY</div><h2>Resource usage</h2></div><span className="live-indicator"><span />LIVE</span></div>
            {chartData.length ? (
              <>
                <div className="resource-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData} margin={{ top: 8, right: 4, left: -22, bottom: 0 }}>
                  <defs><linearGradient id="cpuFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#78a987" stopOpacity={0.22} /><stop offset="100%" stopColor="#78a987" stopOpacity={0} /></linearGradient><linearGradient id="memFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8b8dd1" stopOpacity={0.18} /><stop offset="100%" stopColor="#8b8dd1" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="#eceee9" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#8b9088', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: '#a0a49d', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value}%`} />
                  <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e5e8e1', fontSize: 12 }} />
                  <Area type="monotone" dataKey="cpu" name="CPU" stroke="#6c9f7b" strokeWidth={2} fill="url(#cpuFill)" />
                  <Area type="monotone" dataKey="memory" name="Memory" stroke="#8989c5" strokeWidth={2} fill="url(#memFill)" />
                </AreaChart></ResponsiveContainer></div>
                <div className="chart-legend"><span><i className="chart-legend__cpu" />CPU avg {Math.round(averageMetric(state.nodes, 'cpu'))}%</span><span><i className="chart-legend__mem" />Memory avg {Math.round(averageMetric(state.nodes, 'memory'))}%</span></div>
              </>
            ) : (
              <div className="chart-empty"><Activity size={22} /><span>Connect a node to see resource metrics.</span></div>
            )}
            <div className="telemetry-note"><HardDrive size={14} /><span>GPU memory shows MLX allocations. Compute utilization is not provided by MLX.</span></div>
          </aside>
        </section>

        <section className="panel files-panel">
          <div className="panel-heading files-heading">
            <div><div className="section-kicker">WORK QUEUE</div><h2>Recordings <span className="count-badge">{job?.total ?? 0}</span></h2></div>
            <div className="file-tools">
              <label className="search-box"><span className="sr-only">Search recordings</span><ScanLine size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a recording…" /></label>
            </div>
          </div>
          <FileStatusTabs value={filter} onChange={setFilter} counts={job?.counts ?? null} total={job?.total ?? 0} />
          <FilesTable
            key={`${filter}:${debouncedSearch}:${currentFilePage}`}
            files={files}
            loading={Boolean(job) && fileList.isPending}
            emptyTitle={job ? 'No matching recordings' : 'No batch started'}
            emptyDescription={job ? 'Try changing the search or status filter.' : 'Start a batch to scan the recordings folder and track files here.'}
          />
          {job && <div className="table-footer">
            <span>Showing {matchingFileCount ? currentFilePage * JOB_FILES_PAGE_SIZE + 1 : 0}–{Math.min((currentFilePage + 1) * JOB_FILES_PAGE_SIZE, matchingFileCount)} of {matchingFileCount} matching · {job.total} total</span>
            <div className="file-pagination">
              <button className="button button--outline button--small" disabled={currentFilePage === 0} onClick={() => setFilePage(currentFilePage - 1)}>Previous</button>
              <span>Page {currentFilePage + 1} of {pageCount}</span>
              <button className="button button--outline button--small" disabled={currentFilePage + 1 >= pageCount} onClick={() => setFilePage(currentFilePage + 1)}>Next</button>
            </div>
            <span>{job.counts.running} active across {activeNodes} healthy nodes</span>
          </div>}
        </section>

        <footer className="page-footer"><span>WHISPER TRANSCRIPTION CONTROL</span><span>Local-first · Private by design</span></footer>
      </div>
      <AddNodeDialog open={showAddNode} onOpenChange={setShowAddNode} pending={addNode.isPending} error={addNode.error?.message} onSubmit={(name, url) => void submitNode(name, url)} />
      <ConfirmDialog nodeName={nodeToRemove?.name ?? null} pending={removeNode.isPending} error={removeNode.error?.message} onOpenChange={(open) => { if (!open && !removeNode.isPending) setNodeToRemove(null) }} onConfirm={() => void confirmRemoveNode()} />
    </main>
  )
}

function SummaryCard({ label, value, sub, icon, tone }: { label: string; value: string | number; sub: string; icon: ReactNode; tone: string }) {
  return <article className="summary-card"><div className={`summary-icon summary-icon--${tone}`}>{icon}</div><div className="summary-card__meta"><span>{label}</span><strong>{value}</strong><small>{sub}</small></div></article>
}
