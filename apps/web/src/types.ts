export type SystemUsage = {
  cpu?: { percent?: number; logical_cores?: number }
  memory?: { total_bytes?: number; used_bytes?: number; available_bytes?: number; percent?: number }
  disk?: { total_bytes?: number; used_bytes?: number; free_bytes?: number; percent?: number }
  gpu?: {
    backend?: string
    utilization_percent?: number | null
    memory_active_bytes?: number
    memory_cached_bytes?: number
    memory_peak_bytes?: number
    workers_reporting?: number
  }
  workers?: { configured?: number; busy?: number }
}

export type NodeState = {
  id: string
  name: string
  url: string
  available: boolean
  capacity: number
  active: number
  system: SystemUsage | null
  last_checked: number | null
  error: string | null
}

export type Recording = {
  id: string
  name: string
  status: 'queued' | 'running' | 'completed' | 'skipped' | 'failed'
  progress: number
  stage: string
  node_id: string | null
  node_name: string | null
  error: string | null
}

export type Job = {
  id: string
  status: 'running' | 'stopping' | 'paused' | 'completed' | 'failed'
  created_at: number
  completed_at: number | null
  total: number
  processed: number
  remaining: number
  counts: Record<'queued' | 'running' | 'completed' | 'skipped' | 'failed', number>
  files: Recording[]
}

export type DashboardState = {
  nodes: NodeState[]
  job: Job | null
  recordings_dir: string
  last_job_error: string | null
}
