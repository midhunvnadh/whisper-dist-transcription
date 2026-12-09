import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { probeBackend, transcribeFile } from '../src/backends.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('transcription backend client', () => {
  it('reads health and streams a multipart audio request with SSE progress', async () => {
    let uploadedBody = ''
    const server = createServer((request, response) => {
      if (request.url === '/health') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ status: 'ok', workers: 4, system: { cpu: { percent: 25 } } }))
        return
      }
      request.setEncoding('utf8')
      request.on('data', (chunk: string) => { uploadedBody += chunk })
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end([
          'data: {"status":"preparing"}',
          'data: {"status":"processing","stage":"Transcribing segment 2/3","percent":45}',
          'data: {"status":"completed","text":"hello world"}',
          '',
        ].join('\n\n'))
      })
    })
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as { port: number }).port)
    }))
    const baseUrl = `http://127.0.0.1:${port}`
    const root = await mkdtemp(join(tmpdir(), 'whisper-backend-'))
    directories.push(root)
    const input = join(root, 'sample.m4a')
    const output = join(root, 'transcripts', 'sample.txt')
    await writeFile(input, 'sample audio bytes')
    const progress: Array<[string, number]> = []

    try {
      await expect(probeBackend(baseUrl)).resolves.toEqual({ workers: 4, system: { cpu: { percent: 25 } } })
      await transcribeFile(input, output, baseUrl, (stage, percent) => progress.push([stage, percent]))
      expect(await readFile(output, 'utf8')).toBe('hello world\n')
      expect(progress).toEqual([['Loading model', 0], ['Transcribing segment 2/3', 45], ['Saving transcript', 100]])
      expect(uploadedBody).toContain('filename="sample.m4a"')
      expect(uploadedBody).toContain('sample audio bytes')
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })
})
