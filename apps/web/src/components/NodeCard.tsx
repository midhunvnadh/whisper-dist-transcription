import { Activity, Cpu, HardDrive, MemoryStick, RefreshCw, Server, Trash2, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import type { NodeState } from '../types'

type Props = {
  node: NodeState
  checking: boolean
  onCheck: (id: string) => void
  onRemove: (node: NodeState) => void
}

function percent(value: number | undefined) {
  return typeof value === 'number' ? `${Math.round(value)}%` : '—'
}

function gibibytes(value: number | undefined) {
  return typeof value === 'number' ? `${(value / 1024 ** 3).toFixed(1)} GB` : '—'
}

export function NodeCard({ node, checking, onCheck, onRemove }: Props) {
  const memory = node.system?.memory
  const gpu = node.system?.gpu
  const workers = node.system?.workers

  return (
    <article className="node-card">
      <div className="node-card__top">
        <div className="node-identity">
          <div className={`node-icon ${node.available ? 'node-icon--online' : ''}`}><Server size={18} /></div>
          <div className="node-heading">
            <h3>{node.name}</h3>
            <span className="node-url">{node.url}</span>
          </div>
        </div>
        <span className={`health-pill ${node.available ? 'health-pill--online' : 'health-pill--offline'}`}>
          <span className="health-dot" />{node.available ? 'Online' : 'Offline'}
        </span>
      </div>

      <div className="node-capacity">
        <span><Zap size={14} /> Worker capacity</span>
        <strong>{node.active}<i>/</i>{node.capacity}</strong>
      </div>
      <div className="capacity-track"><span style={{ width: `${node.capacity ? Math.min(100, node.active / node.capacity * 100) : 0}%` }} /></div>

      <div className="node-metrics">
        <Metric icon={<Cpu size={15} />} label="CPU" value={percent(node.system?.cpu?.percent)} />
        <Metric icon={<MemoryStick size={15} />} label="Memory" value={percent(memory?.percent)} />
        <Metric icon={<Activity size={15} />} label="MLX active" value={gibibytes(gpu?.memory_active_bytes)} />
        <Metric icon={<HardDrive size={15} />} label="Disk" value={percent(node.system?.disk?.percent)} />
      </div>
      <div className="node-card__bottom">
        <span className="node-note">
          {workers?.busy ?? node.active} busy · {workers?.configured ?? node.capacity} workers
          {typeof gpu?.utilization_percent !== 'number' && <span className="muted"> · GPU compute n/a</span>}
        </span>
        <div className="node-actions">
          <button className="icon-button" aria-label={`Check ${node.name}`} onClick={() => onCheck(node.id)} disabled={checking}>
            <RefreshCw size={15} className={checking ? 'spin' : ''} />
          </button>
          <button className="icon-button icon-button--danger" aria-label={`Remove ${node.name}`} onClick={() => onRemove(node)} disabled={node.active > 0}>
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      {!node.available && node.error && <div className="node-error">{node.error}</div>}
    </article>
  )
}

function Metric({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <div className="node-metric"><span className="node-metric__label">{icon}{label}</span><strong>{value}</strong></div>
}
