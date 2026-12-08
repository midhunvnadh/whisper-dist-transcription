import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobManager } from '../src/job-manager.js'
import { createApp } from '../src/server.js'

const directories: string[] = []

describe('Hono control API', () => {
  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  it('validates, adds, health-checks, and removes nodes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'whisper-api-'))
    directories.push(root)
    const manager = new JobManager({
      recordingsDir: join(root, 'recordings'),
      outputsDir: join(root, 'transcripts'),
      nodeStore: join(root, 'nodes.json'),
      initialUrls: [],
      probe: vi.fn(async () => ({ workers: 2, system: { cpu: { percent: 30 } } })),
    })
    const app = createApp(manager, false)

    const invalid = await app.request('/api/nodes', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'bad', url: 'ftp://node.local' }),
    })
    expect(invalid.status).toBe(422)

    const created = await app.request('/api/nodes', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Studio', url: 'http://studio.local:8000' }),
    })
    expect(created.status).toBe(201)
    const node = await created.json() as { id: string; capacity: number; system: { cpu: { percent: number } } }
    expect(node.capacity).toBe(2)
    expect(node.system.cpu.percent).toBe(30)

    const duplicate = await app.request('/api/nodes', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Again', url: 'http://studio.local:8000/' }),
    })
    expect(duplicate.status).toBe(422)

    const health = await app.request(`/api/nodes/${node.id}/health`, { method: 'POST' })
    expect(health.status).toBe(200)
    const deleted = await app.request(`/api/nodes/${node.id}`, { method: 'DELETE' })
    expect(deleted.status).toBe(204)
    const missing = await app.request(`/api/nodes/${node.id}/health`, { method: 'POST' })
    expect(missing.status).toBe(404)
    expect((await app.request('/api/state')).status).toBe(200)
  })

  it('publishes job routes in the generated OpenAPI document', async () => {
    const root = await mkdtemp(join(tmpdir(), 'whisper-openapi-'))
    directories.push(root)
    const manager = new JobManager({
      recordingsDir: join(root, 'recordings'), outputsDir: join(root, 'transcripts'),
      nodeStore: join(root, 'nodes.json'), initialUrls: [],
    })
    const app = createApp(manager, false)
    const response = await app.request('/openapi.json')
    expect(response.status).toBe(200)
    const document = await response.json() as { paths: Record<string, unknown> }
    expect(document.paths['/api/jobs']).toBeDefined()
    expect(document.paths['/api/jobs/{jobId}/resume']).toBeDefined()
  })
})
