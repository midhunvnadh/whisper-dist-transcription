import { serve } from '@hono/node-server'
import { JobManager } from './job-manager.js'
import { createApp } from './server.js'

const manager = new JobManager()
await manager.start()
const app = createApp(manager)
const port = Number(process.env.PORT ?? 8001)
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, (info) => {
  console.info(`Whisper control API listening at http://${info.address}:${info.port}`)
})

async function shutdown() {
  server.close()
  await manager.close()
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
