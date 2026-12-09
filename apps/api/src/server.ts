import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { swaggerUI } from '@hono/swagger-ui'
import { serveStatic } from '@hono/node-server/serve-static'
import { ConflictError, JobManager, MissingEntityError, ValidationError } from './job-manager.js'
import { repoRoot } from './config.js'

const ErrorSchema = z.object({ error: z.string() })
const SystemSchema = z.record(z.string(), z.unknown()).nullable()
const NodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  available: z.boolean(),
  capacity: z.number().int(),
  active: z.number().int(),
  system: SystemSchema,
  last_checked: z.number().nullable(),
  error: z.string().nullable(),
  workers: z.object({ configured: z.number().int(), busy: z.number().int() }).optional(),
})
const RecordingSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'skipped', 'failed']),
  progress: z.number(),
  stage: z.string(),
  node_id: z.string().nullable(),
  node_name: z.string().nullable(),
  error: z.string().nullable(),
})
const JobSchema = z.object({
  id: z.string(),
  status: z.enum(['running', 'stopping', 'paused', 'completed', 'failed']),
  created_at: z.number(),
  completed_at: z.number().nullable(),
  total: z.number().int(),
  processed: z.number().int(),
  remaining: z.number().int(),
  counts: z.object({
    queued: z.number().int(), running: z.number().int(), completed: z.number().int(),
    skipped: z.number().int(), failed: z.number().int(),
  }),
})
const JobFilesSchema = z.object({
  files: z.array(RecordingSchema),
  total: z.number().int(),
  offset: z.number().int(),
  limit: z.number().int(),
})
const StateSchema = z.object({
  nodes: z.array(NodeSchema),
  job: JobSchema.nullable(),
  recordings_dir: z.string(),
  last_job_error: z.string().nullable(),
})
const domainErrorResponses = {
  404: { description: 'Resource not found', content: { 'application/json': { schema: ErrorSchema } } },
  409: { description: 'Operation conflicts with current state', content: { 'application/json': { schema: ErrorSchema } } },
  422: { description: 'Request is not valid', content: { 'application/json': { schema: ErrorSchema } } },
  500: { description: 'Internal server error', content: { 'application/json': { schema: ErrorSchema } } },
}

const nodeCreateRoute = createRoute({
  method: 'post',
  path: '/api/nodes',
  tags: ['nodes'],
  summary: 'Add a transcription node and check its health',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({ name: z.string().trim().min(1).max(100), url: z.string().url().max(500) }),
        },
      },
    },
  },
  responses: {
    201: { description: 'The node was added', content: { 'application/json': { schema: NodeSchema } } },
    ...domainErrorResponses,
  },
})

const nodeHealthRoute = createRoute({
  method: 'post',
  path: '/api/nodes/{nodeId}/health',
  tags: ['nodes'],
  summary: 'Run a health check for one node',
  request: { params: z.object({ nodeId: z.string() }) },
  responses: {
    200: { description: 'Latest health status', content: { 'application/json': { schema: NodeSchema } } },
    ...domainErrorResponses,
  },
})

const nodeDeleteRoute = createRoute({
  method: 'delete',
  path: '/api/nodes/{nodeId}',
  tags: ['nodes'],
  summary: 'Remove a node from the pool',
  request: { params: z.object({ nodeId: z.string() }) },
  responses: {
    204: { description: 'The node was removed' },
    ...domainErrorResponses,
  },
})

const startJobRoute = createRoute({
  method: 'post',
  path: '/api/jobs',
  tags: ['jobs'],
  summary: 'Scan the recordings folder and start a batch',
  responses: {
    202: { description: 'Batch accepted', content: { 'application/json': { schema: JobSchema } } },
    ...domainErrorResponses,
  },
})

const stopJobRoute = createRoute({
  method: 'post',
  path: '/api/jobs/{jobId}/stop',
  tags: ['jobs'],
  summary: 'Stop dispatching and pause after active recordings finish',
  request: { params: z.object({ jobId: z.string() }) },
  responses: {
    200: { description: 'Batch is stopping', content: { 'application/json': { schema: JobSchema } } },
    ...domainErrorResponses,
  },
})

const resumeJobRoute = createRoute({
  method: 'post',
  path: '/api/jobs/{jobId}/resume',
  tags: ['jobs'],
  summary: 'Resume queued recordings in a paused batch',
  request: { params: z.object({ jobId: z.string() }) },
  responses: {
    200: { description: 'Batch resumed', content: { 'application/json': { schema: JobSchema } } },
    ...domainErrorResponses,
  },
})

const jobFilesRoute = createRoute({
  method: 'get',
  path: '/api/jobs/{jobId}/files',
  tags: ['jobs'],
  summary: 'List a filtered page of recordings in a batch',
  request: {
    params: z.object({ jobId: z.string() }),
    query: z.object({
      offset: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(100).default(100),
      status: z.enum(['queued', 'running', 'completed', 'skipped', 'failed']).optional(),
      search: z.string().trim().max(200).optional(),
    }),
  },
  responses: {
    200: { description: 'A page of matching recordings', content: { 'application/json': { schema: JobFilesSchema } } },
    ...domainErrorResponses,
  },
})

export function createApp(manager = new JobManager(), serveFrontend = true) {
  const app = new OpenAPIHono()
  app.use('/api/*', cors({
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    allowMethods: ['GET', 'POST', 'DELETE'],
    allowHeaders: ['Content-Type', 'Accept'],
  }))

  app.openapi(createRoute({
    method: 'get', path: '/api/state', tags: ['dashboard'], summary: 'Get nodes and current batch state',
    responses: { 200: { description: 'Current dashboard snapshot', content: { 'application/json': { schema: StateSchema } } } },
  }), (context) => context.json(manager.snapshot()))

  app.get('/api/events', (context) => streamSSE(context, async (stream) => {
    while (!stream.closed) {
      await stream.writeSSE({ event: 'state', data: JSON.stringify(manager.snapshot()) })
      await stream.sleep(1000)
    }
  }))

  app.openapi(nodeCreateRoute, async (context) => {
    try {
      const body = context.req.valid('json')
      const node = await manager.addNode(body.name, body.url)
      return context.json(node, 201)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(nodeHealthRoute, async (context) => {
    try {
      const { nodeId } = context.req.valid('param')
      return context.json(await manager.checkNode(nodeId), 200)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(nodeDeleteRoute, async (context) => {
    try {
      const { nodeId } = context.req.valid('param')
      await manager.removeNode(nodeId)
      return context.body(null, 204)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(startJobRoute, async (context) => {
    try {
      return context.json(await manager.startJob(), 202)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(stopJobRoute, (context) => {
    try {
      const { jobId } = context.req.valid('param')
      return context.json(manager.stopJob(jobId), 200)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(resumeJobRoute, (context) => {
    try {
      const { jobId } = context.req.valid('param')
      return context.json(manager.resumeJob(jobId), 200)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.openapi(jobFilesRoute, (context) => {
    try {
      const { jobId } = context.req.valid('param')
      const { offset, limit, status, search } = context.req.valid('query')
      return context.json(manager.listJobFiles(jobId, { offset, limit, status, search }), 200)
    } catch (error) {
      return domainError(context, error)
    }
  })

  app.doc('/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Whisper Transcription Control API', version: '1.0.0' },
  })
  app.get('/docs', swaggerUI({ url: '/openapi.json' }))

  const webDist = resolve(repoRoot, 'apps/web/dist')
  if (serveFrontend && existsSync(webDist)) {
    app.get('/assets/*', serveStatic({
      root: repoRoot,
      rewriteRequestPath: (path) => `/apps/web/dist${path}`,
    }))
    app.get('*', async (context) => {
      if (context.req.path.startsWith('/api/')) return context.json({ error: 'Not found' }, 404)
      return context.html(await readFile(resolve(webDist, 'index.html'), 'utf8'))
    })
  }

  app.onError((error, context) => {
    console.error(error)
    return context.json({ error: 'Internal server error' }, 500)
  })
  app.notFound((context) => context.json({ error: 'Not found' }, 404))
  return app
}

function domainError(context: Context, error: unknown) {
  if (error instanceof MissingEntityError) return context.json({ error: error.message }, 404)
  if (error instanceof ConflictError) return context.json({ error: error.message }, 409)
  if (error instanceof ValidationError) return context.json({ error: error.message }, 422)
  console.error(error)
  return context.json({ error: 'Internal server error' }, 500)
}
