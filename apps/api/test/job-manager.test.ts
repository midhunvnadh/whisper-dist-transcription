import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackendUnavailable, type BackendHealth } from '../src/backends.js'
import { JobManager } from '../src/job-manager.js'

const directories: string[] = []

async function fixture(savedNodeUrls: string[] = [], overrides: Record<string, unknown> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'whisper-manager-'))
  directories.push(root)
  const recordingsDir = join(root, 'recordings')
  const outputsDir = join(root, 'transcripts')
  const nodeStore = join(root, 'state', 'nodes.json')
  await mkdir(recordingsDir, { recursive: true })
  if (savedNodeUrls.length) {
    await mkdir(dirname(nodeStore), { recursive: true })
    await writeFile(nodeStore, `${JSON.stringify(savedNodeUrls.map((url, index) => ({
      id: `saved-node-${index + 1}`,
      name: new URL(url).hostname,
      url: url.replace(/\/$/, ''),
    })), null, 2)}\n`)
  }
  const health: BackendHealth = { workers: 1, system: { cpu: { percent: 12 } } }
  const manager = new JobManager({
    recordingsDir,
    outputsDir,
    nodeStore,
    probe: vi.fn(async () => health),
    healthIntervalMs: 50,
    ...overrides,
  })
  return { manager, root, recordingsDir, outputsDir }
}

async function until(predicate: () => boolean, timeout = 2000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('Timed out waiting for batch state')
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('JobManager', () => {
  it('persists added nodes and rejects duplicate or invalid URLs', async () => {
    const { manager, root } = await fixture()
    await manager.start()
    expect(JSON.parse(await readFile(join(root, 'state', 'nodes.json'), 'utf8'))).toEqual([])
    const node = await manager.addNode('Studio', 'http://studio.local:8000/')
    expect(node.available).toBe(true)
    expect(node.capacity).toBe(1)
    expect(manager.snapshot().nodes[0].system).toEqual({ cpu: { percent: 12 } })
    await expect(manager.addNode('Duplicate', 'http://studio.local:8000')).rejects.toThrow('already configured')
    await expect(manager.addNode('Invalid', 'ftp://studio.local')).rejects.toThrow('HTTP or HTTPS')
    const stored = JSON.parse(await readFile(join(root, 'state', 'nodes.json'), 'utf8'))
    expect(stored).toHaveLength(1)
    await manager.close()

    const restored = new JobManager({
      recordingsDir: join(root, 'recordings'),
      outputsDir: join(root, 'transcripts'),
      nodeStore: join(root, 'state', 'nodes.json'),
      probe: vi.fn(async () => health),
    })
    await restored.start()
    expect(restored.snapshot().nodes.map(({ id, name, url }) => ({ id, name, url }))).toEqual(stored)
    await restored.removeNode(node.id)
    expect(JSON.parse(await readFile(join(root, 'state', 'nodes.json'), 'utf8'))).toEqual([])
    await restored.close()
  })

  it('tracks completed and already-transcribed recordings', async () => {
    const transcribe = vi.fn(async (_path: string, output: string, _url: string, update: (stage: string, progress: number) => void) => {
      update('Transcribing', 71)
      await mkdir(dirname(output), { recursive: true })
      await writeFile(output, 'transcript\n')
    })
    const { manager, recordingsDir, outputsDir } = await fixture(['http://node.local:8000'], { transcribe })
    await mkdir(join(recordingsDir, 'nested'), { recursive: true })
    await writeFile(join(recordingsDir, 'nested', 'first.m4a'), 'audio')
    await writeFile(join(recordingsDir, 'already.m4a'), 'audio')
    await mkdir(outputsDir, { recursive: true })
    await writeFile(join(outputsDir, 'already.txt'), 'old transcript')
    await manager.start()
    const started = await manager.startJob()
    expect(started?.total).toBe(2)
    await until(() => manager.snapshot().job?.status === 'completed')
    const job = manager.snapshot().job!
    expect(job.counts.completed).toBe(1)
    expect(job.counts.skipped).toBe(1)
    expect(job.processed).toBe(2)
    expect(job.remaining).toBe(0)
    expect(manager.listJobFiles(job.id, { offset: 0, limit: 1, status: 'completed' })).toMatchObject({
      total: 1,
      files: [{ id: 'nested/first.m4a', status: 'completed', node_name: 'node.local' }],
    })
    expect(manager.listJobFiles(job.id, { offset: 0, limit: 10, status: 'skipped' }).total).toBe(1)
    expect(await readFile(join(outputsDir, 'nested', 'first.txt'), 'utf8')).toBe('transcript\n')
    await manager.close()
  })

  it('pages and searches job files without exposing recording paths', async () => {
    const { manager, recordingsDir } = await fixture()
    await mkdir(join(recordingsDir, 'nested'), { recursive: true })
    await writeFile(join(recordingsDir, 'alpha.m4a'), 'audio')
    await writeFile(join(recordingsDir, 'nested', 'beta.m4a'), 'audio')
    await manager.start()
    const job = await manager.startJob()

    const firstPage = manager.listJobFiles(job!.id, { offset: 0, limit: 1 })
    expect(firstPage.files).toHaveLength(1)
    expect(firstPage.total).toBe(2)
    expect(firstPage.files[0]).not.toHaveProperty('path')

    const search = manager.listJobFiles(job!.id, { offset: 0, limit: 10, search: 'BETA' })
    expect(search.total).toBe(1)
    expect(search.files[0].name).toBe('nested/beta.m4a')
    await manager.close()
  })

  it('retries a connection failure on a healthy node', async () => {
    const attempts: string[] = []
    const transcribe = vi.fn(async (_path: string, output: string, url: string) => {
      attempts.push(url)
      if (url.includes('node-a')) throw new BackendUnavailable('connection dropped')
      await mkdir(dirname(output), { recursive: true })
      await writeFile(output, 'retry succeeded')
    })
    const { manager, recordingsDir } = await fixture(
      ['http://node-a.local:8000', 'http://node-b.local:8000'],
      { transcribe },
    )
    await writeFile(join(recordingsDir, 'retry.m4a'), 'audio')
    await manager.start()
    await manager.startJob()
    await until(() => manager.snapshot().job?.status === 'completed')
    expect(attempts).toEqual(['http://node-a.local:8000', 'http://node-b.local:8000'])
    expect(manager.snapshot().job?.counts.completed).toBe(1)
    await manager.close()
  })

  it('pauses after active work settles and resumes queued files', async () => {
    let callCount = 0
    let releaseFirst: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const transcribe = vi.fn(async (_path: string, output: string) => {
      callCount += 1
      if (callCount === 1) {
        releaseFirst?.()
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await mkdir(dirname(output), { recursive: true })
      await writeFile(output, 'ok')
    })
    const { manager, recordingsDir } = await fixture(['http://node.local:8000'], { transcribe })
    await writeFile(join(recordingsDir, 'first.m4a'), 'audio')
    await writeFile(join(recordingsDir, 'second.m4a'), 'audio')
    await manager.start()
    const job = await manager.startJob()
    await firstStarted
    manager.stopJob(job!.id)
    await until(() => manager.snapshot().job?.status === 'paused')
    expect(manager.snapshot().job?.counts.completed).toBe(1)
    expect(manager.snapshot().job?.counts.queued).toBe(1)
    manager.resumeJob(job!.id)
    await until(() => manager.snapshot().job?.status === 'completed')
    expect(manager.snapshot().job?.counts.completed).toBe(2)
    await manager.close()
  })
})
