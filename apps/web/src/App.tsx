import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowUpRight, Check, ChevronDown, CircleHelp, Cloud, FolderOpen, HardDrive, Layers3, Plus, Radio, ScanLine, Server, X } from 'lucide-react'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { FilesTable } from './components/FilesTable'
import { NodeCard } from './components/NodeCard'
import { api } from './lib/api'
import { useDashboard } from './lib/useDashboard'
import type { DashboardState, NodeState, SystemUsage } from './types'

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
  const [nodeName, setNodeName] = useState('')
  const [nodeUrl, setNodeUrl] = useState('')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')

  const addNode = useAction(api.addNode)
  const checkNode = useAction(api.checkNode)
  const removeNode = useAction(api.removeNode)
  const startJob = useAction<void, DashboardState['job']>(() => api.startJob())
  const stopJob = useAction(api.stopJob)
  const resumeJob = useAction(api.resumeJob)

  const state = data ?? { nodes: [], job: null, recordings_dir: '', last_job_error: null }
  const job = state.job
  const files = job?.files ?? []
  const filteredFiles = useMemo(() => files.filter((file) => {
    const matchesStatus = filter === 'all' || file.status === filter
    const matchesSearch = file.name.toLowerCase().includes(search.toLowerCase())
    return matchesStatus && matchesSearch
  }), [files, filter, search])
  const activeNodes = state.nodes.filter((node) => node.available).length
  const completion = job?.total ? job.processed / job.total * 100 : 0
  const chartData = state.nodes.map((node) => ({
    name: node.name,
    cpu: node.system?.cpu?.percent ?? 0,
    memory: node.system?.memory?.percent ?? 0,
  }))
  const actionError = [addNode.error, checkNode.error, removeNode.error, startJob.error, stopJob.error, resumeJob.error]
    .find(Boolean)?.message

  async function submitNode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      await addNode.mutateAsync({ name: nodeName, url: nodeUrl })
      setNodeName('')
      setNodeUrl('')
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

  async function onRemoveNode(node: NodeState) {
    if (!window.confirm(`Remove ${node.name} from the node pool?`)) return
    try {
      await removeNode.mutateAsync(node.id)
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
              <button className="button button--outline button--small" onClick={() => setShowAddNode((visible) => !visible)}><Plus size={15} />Add node</button>
            </div>
            {showAddNode && (
              <form className="add-node-form" onSubmit={submitNode}>
                <div className="form-heading"><div><h3>Connect a backend</h3><p>Add a Whisper server to this pool.</p></div><button type="button" className="icon-button" aria-label="Close form" onClick={() => setShowAddNode(false)}><X size={16} /></button></div>
                <div className="form-fields">
                  <label>Display name<input value={nodeName} onChange={(event) => setNodeName(event.target.value)} placeholder="Studio Mac mini" required maxLength={100} /></label>
                  <label>Base URL<input value={nodeUrl} onChange={(event) => setNodeUrl(event.target.value)} placeholder="http://192.168.1.20:8000" type="url" required /></label>
                  <button className="button button--primary button--small" disabled={addNode.isPending}>{addNode.isPending ? 'Checking…' : 'Add and check'}<ArrowUpRight size={15} /></button>
                </div>
                {addNode.error && <p className="form-error">{addNode.error.message}</p>}
              </form>
            )}
            {state.nodes.length ? <div className="nodes-list">{state.nodes.map((node) => <NodeCard key={node.id} node={node} checking={checkNode.isPending && checkNode.variables === node.id} onCheck={onCheckNode} onRemove={(value) => void onRemoveNode(value)} />)}</div> : (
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
              <label className="filter-select"><span className="sr-only">Filter recordings</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All files</option><option value="running">In progress</option><option value="queued">Queued</option><option value="completed">Completed</option><option value="skipped">Skipped</option><option value="failed">Failed</option></select><ChevronDown size={13} /></label>
            </div>
          </div>
          <FilesTable files={filteredFiles} />
          {files.length > 0 && <div className="table-footer">Showing {filteredFiles.length} of {files.length} recordings<span>{job?.counts.running ?? 0} active across {activeNodes} healthy nodes</span></div>}
        </section>

        <footer className="page-footer"><span>WHISPER TRANSCRIPTION CONTROL</span><span>Local-first · Private by design</span></footer>
      </div>
    </main>
  )
}

function SummaryCard({ label, value, sub, icon, tone }: { label: string; value: string | number; sub: string; icon: ReactNode; tone: string }) {
  return <article className="summary-card"><div className={`summary-icon summary-icon--${tone}`}>{icon}</div><div className="summary-card__meta"><span>{label}</span><strong>{value}</strong><small>{sub}</small></div></article>
}
