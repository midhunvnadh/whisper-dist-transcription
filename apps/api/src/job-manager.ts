import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { BackendUnavailable, probeBackend, transcribeFile, type BackendHealth } from './backends.js'
import { nodeStorePath, recordingsDirectory, transcriptsDirectory } from './config.js'

export type RecordingStatus = 'queued' | 'running' | 'completed' | 'skipped' | 'failed'
export type JobStatus = 'running' | 'stopping' | 'paused' | 'completed' | 'failed'

export type NodeState = {
  id: string
  name: string
  url: string
  available: boolean
  capacity: number
  active: number
  system: Record<string, unknown> | null
  last_checked: number | null
  error: string | null
}

export type RecordingState = {
  id: string
  name: string
  path: string
  status: RecordingStatus
  progress: number
  stage: string
  node_id: string | null
  error: string | null
}

export type JobState = {
  id: string
  status: JobStatus
  created_at: number
  completed_at: number | null
  stop_requested: boolean
  files: RecordingState[]
  task: Promise<void> | null
}

export type ManagerSnapshot = {
  nodes: Array<NodeState & { workers: { configured: number; busy: number } }>
  job: null | {
    id: string
    status: JobStatus
    created_at: number
    completed_at: number | null
    total: number
    processed: number
    remaining: number
    counts: Record<RecordingStatus, number>
  }
  recordings_dir: string
  last_job_error: string | null
}

type ManagerOptions = {
  recordingsDir?: string
  outputsDir?: string
  nodeStore?: string
  probe?: (url: string) => Promise<BackendHealth>
  transcribe?: typeof transcribeFile
  healthIntervalMs?: number
}

const defaultOptions = {
  recordingsDir: recordingsDirectory,
  outputsDir: transcriptsDirectory,
  nodeStore: nodeStorePath,
}

export class JobManager {
  readonly nodes = new Map<string, NodeState>()
  readonly recordingsDir: string
  readonly outputsDir: string
  readonly nodeStore: string
  readonly probe: (url: string) => Promise<BackendHealth>
  readonly transcribe: typeof transcribeFile
  readonly healthIntervalMs: number
  job: JobState | null = null
  lastJobError: string | null = null
  #healthTimer: NodeJS.Timeout | null = null

  constructor(options: ManagerOptions = {}) {
    const resolved = { ...defaultOptions, ...options }
    this.recordingsDir = resolve(resolved.recordingsDir)
    this.outputsDir = resolve(resolved.outputsDir)
    this.nodeStore = resolve(resolved.nodeStore)
    this.probe = resolved.probe ?? probeBackend
    this.transcribe = resolved.transcribe ?? transcribeFile
    this.healthIntervalMs = resolved.healthIntervalMs ?? 5000
  }

  async start() {
    await this.#loadNodes()
    await this.checkAllNodes()
    this.#healthTimer = setInterval(() => void this.checkAllNodes(), this.healthIntervalMs)
    this.#healthTimer.unref()
  }

  async close() {
    if (this.#healthTimer) clearInterval(this.#healthTimer)
    this.#healthTimer = null
    if (this.job?.task && ['running', 'stopping'].includes(this.job.status)) {
      this.job.stop_requested = true
      this.job.status = 'stopping'
      await this.job.task
    }
  }

  snapshot(): ManagerSnapshot {
    const nodes = [...this.nodes.values()].map((node) => ({
      ...structuredClone(node),
      workers: { configured: node.capacity, busy: node.active },
    }))
    if (!this.job) {
      return { nodes, job: null, recordings_dir: this.recordingsDir, last_job_error: this.lastJobError }
    }

    const counts: Record<RecordingStatus, number> = {
      queued: 0, running: 0, completed: 0, skipped: 0, failed: 0,
    }
    for (const file of this.job.files) counts[file.status] += 1
    const processed = counts.completed + counts.skipped + counts.failed
    return {
      nodes,
      recordings_dir: this.recordingsDir,
      last_job_error: this.lastJobError,
      job: {
        id: this.job.id,
        status: this.job.status,
        created_at: this.job.created_at,
        completed_at: this.job.completed_at,
        total: this.job.files.length,
        processed,
        remaining: this.job.files.length - processed,
        counts,
      },
    }
  }

  listJobFiles(
    jobId: string,
    options: { offset: number; limit: number; status?: RecordingStatus; search?: string },
  ) {
    const job = this.#getJob(jobId)
    const search = options.search?.trim().toLocaleLowerCase() ?? ''
    const toPublicFile = (file: RecordingState) => {
      const { path: _path, ...publicFile } = file
      return {
        ...publicFile,
        node_name: file.node_id ? this.nodes.get(file.node_id)?.name ?? null : null,
      }
    }

    if (!options.status && !search) {
      return {
        files: job.files.slice(options.offset, options.offset + options.limit).map(toPublicFile),
        total: job.files.length,
        offset: options.offset,
        limit: options.limit,
      }
    }

    const files: Array<Omit<RecordingState, 'path'> & { node_name: string | null }> = []
    let total = 0

    for (const file of job.files) {
      if (options.status && file.status !== options.status) continue
      if (search && !file.name.toLocaleLowerCase().includes(search)) continue
      if (total >= options.offset && files.length < options.limit) {
        files.push(toPublicFile(file))
      }
      total += 1
    }

    return { files, total, offset: options.offset, limit: options.limit }
  }

  async addNode(name: string, rawUrl: string): Promise<NodeState> {
    const cleanName = name.trim()
    if (!cleanName) throw new ValidationError('Node name is required')
    const url = normalizeUrl(rawUrl)
    const baseUrl = url.href.replace(/\/$/, '')
    if ([...this.nodes.values()].some((node) => node.url === baseUrl)) {
      throw new ValidationError('That backend URL is already configured')
    }
    const node = createNode(cleanName, baseUrl)
    this.nodes.set(node.id, node)
    await this.#saveNodes()
    await this.checkNode(node.id)
    return structuredClone(node)
  }

  async checkNode(id: string): Promise<NodeState> {
    const node = this.nodes.get(id)
    if (!node) throw new MissingEntityError('Node not found')
    try {
      const health = await this.probe(node.url)
      this.#applyHealth(node, health)
    } catch (error) {
      this.#markUnavailable(node, error)
    }
    return structuredClone(node)
  }

  async checkAllNodes() {
    await Promise.all([...this.nodes.keys()].map((id) => this.checkNode(id)))
  }

  async removeNode(id: string) {
    const node = this.nodes.get(id)
    if (!node) throw new MissingEntityError('Node not found')
    if (node.active) throw new ConflictError('Stop the batch before removing a node with active work')
    this.nodes.delete(id)
    await this.#saveNodes()
  }

  async startJob(): Promise<NonNullable<ManagerSnapshot['job']>> {
    if (this.job && ['running', 'stopping'].includes(this.job.status)) {
      throw new ConflictError('A batch is already running')
    }
    await mkdir(this.outputsDir, { recursive: true })
    const paths = await findRecordings(this.recordingsDir)
    const files: RecordingState[] = []
    for (const path of paths) {
      const id = relative(this.recordingsDir, path).split(sep).join('/')
      const outputPath = resolve(this.outputsDir, id.replace(/\.m4a$/i, '.txt'))
      const exists = await fileExists(outputPath)
      files.push({
        id,
        name: id,
        path,
        status: exists ? 'skipped' : 'queued',
        progress: exists ? 100 : 0,
        stage: exists ? 'Already transcribed' : 'Waiting',
        node_id: null,
        error: null,
      })
    }
    const job: JobState = {
      id: randomUUID(), status: 'running', created_at: Date.now() / 1000,
      completed_at: null, stop_requested: false, files, task: null,
    }
    this.job = job
    this.lastJobError = null
    job.task = this.#runJob(job)
    return this.snapshot().job!
  }

  stopJob(id: string): NonNullable<ManagerSnapshot['job']> {
    const job = this.#getJob(id)
    if (job.status !== 'running') throw new ConflictError('This batch is not running')
    job.stop_requested = true
    job.status = 'stopping'
    return this.snapshot().job!
  }

  resumeJob(id: string): NonNullable<ManagerSnapshot['job']> {
    const job = this.#getJob(id)
    if (job.status !== 'paused') throw new ConflictError('Only a paused batch can be resumed')
    job.stop_requested = false
    job.status = 'running'
    job.task = this.#runJob(job)
    return this.snapshot().job!
  }

  #getJob(id: string) {
    if (!this.job || this.job.id !== id) throw new MissingEntityError('Batch not found')
    return this.job
  }

  #applyHealth(node: NodeState, health: BackendHealth) {
    node.available = true
    node.capacity = health.workers
    node.system = health.system
    node.error = null
    node.last_checked = Date.now() / 1000
  }

  #markUnavailable(node: NodeState, error: unknown) {
    node.available = false
    node.capacity = 0
    node.error = error instanceof Error ? error.message : String(error)
    node.last_checked = Date.now() / 1000
  }

  async #runJob(job: JobState) {
    const pending = job.files.filter((file) => file.status === 'queued')
    const running = new Map<string, Promise<void>>()
    let nextNode = 0

    try {
      while (pending.length || running.size) {
        if (!job.stop_requested) {
          while (pending.length) {
            const nodes = [...this.nodes.values()]
            const eligible = nodes.filter((node) => node.available && node.active < node.capacity)
            if (!eligible.length) break

            const node = eligible[nextNode % eligible.length]
            nextNode += 1
            const recording = pending.shift()!
            recording.status = 'running'
            recording.stage = 'Starting'
            recording.node_id = node.id
            recording.error = null
            node.active += 1

            const task = this.#runRecording(job, recording, node)
              .then(() => {
                recording.status = 'completed'
                recording.progress = 100
                recording.stage = 'Completed'
              })
              .catch((error: unknown) => {
                if (error instanceof BackendUnavailable) {
                  recording.status = 'queued'
                  recording.progress = 0
                  recording.stage = 'Waiting for an available node'
                  recording.node_id = null
                  this.#markUnavailable(node, error)
                  pending.unshift(recording)
                } else {
                  recording.status = 'failed'
                  recording.stage = 'Failed'
                  recording.error = error instanceof Error ? error.message : String(error)
                }
              })
              .finally(() => {
                node.active = Math.max(0, node.active - 1)
                running.delete(recording.id)
              })
            running.set(recording.id, task)
          }
        }

        if (running.size) await Promise.race([...running.values(), delay(400)])
        else if (pending.length) await delay(400)

        if (job.stop_requested && running.size === 0) {
          job.status = 'paused'
          return
        }
      }
      job.status = 'completed'
      job.completed_at = Date.now() / 1000
    } catch (error) {
      this.lastJobError = error instanceof Error ? error.message : String(error)
      job.status = 'failed'
      job.completed_at = Date.now() / 1000
    }
  }

  async #runRecording(job: JobState, recording: RecordingState, node: NodeState) {
    const relativePath = relative(this.recordingsDir, recording.path)
    const outputPath = resolve(this.outputsDir, relativePath.replace(/\.m4a$/i, '.txt'))
    const update = (stage: string, progress: number) => {
      if (this.job?.id !== job.id || recording.status !== 'running') return
      recording.stage = stage
      recording.progress = Math.max(0, Math.min(100, progress))
    }
    await this.transcribe(recording.path, outputPath, node.url, update)
  }

  async #loadNodes() {
    try {
      const stored = JSON.parse(await readFile(this.nodeStore, 'utf8')) as Array<Pick<NodeState, 'id' | 'name' | 'url'>>
      this.nodes.clear()
      for (const item of stored) this.nodes.set(item.id, createNode(item.name, item.url, item.id))
    } catch (error) {
      if (isMissingFile(error)) {
        await this.#saveNodes()
        return
      }
      throw error
    }
  }

  async #saveNodes() {
    await mkdir(dirname(this.nodeStore), { recursive: true })
    const temporary = `${this.nodeStore}.tmp`
    const data = [...this.nodes.values()].map(({ id, name, url }) => ({ id, name, url }))
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    await rename(temporary, this.nodeStore)
  }
}

export class MissingEntityError extends Error {}
export class ConflictError extends Error {}
export class ValidationError extends Error {}

function createNode(name: string, url: string, id: string = randomUUID()): NodeState {
  return { id, name, url, available: false, capacity: 0, active: 0, system: null, last_checked: null, error: null }
}

function normalizeUrl(rawUrl: string): URL {
  let url: URL
  try {
    url = new URL(rawUrl.trim())
  } catch {
    throw new ValidationError('Enter a valid HTTP or HTTPS base URL')
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    throw new ValidationError('Enter a valid HTTP or HTTPS base URL')
  }
  url.pathname = url.pathname.replace(/\/$/, '')
  url.search = ''
  url.hash = ''
  return url
}

async function findRecordings(directory: string): Promise<string[]> {
  const paths: string[] = []
  async function visit(folder: string) {
    const entries = await readdir(folder, { withFileTypes: true })
    for (const entry of entries) {
      const path = resolve(folder, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile() && extname(entry.name).toLowerCase() === '.m4a') paths.push(path)
    }
  }
  await visit(directory)
  return paths.sort((left, right) => basename(left).localeCompare(basename(right)))
}

async function fileExists(path: string) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
}

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
}
