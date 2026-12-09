import { request } from 'undici'
import FormData from 'form-data'
import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export type BackendHealth = {
  workers: number
  system: Record<string, unknown> | null
}

export class BackendUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackendUnavailable'
  }
}

class TranscriptionFailed extends Error {}

export async function probeBackend(baseUrl: string): Promise<BackendHealth> {
  const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`)
  const payload: unknown = await response.json()
  if (!payload || typeof payload !== 'object' || !('status' in payload) || payload.status !== 'ok') {
    throw new Error('Unexpected health response')
  }
  const workers = 'workers' in payload ? Number(payload.workers) : 1
  if (!Number.isInteger(workers) || workers < 1) throw new Error('Health response must report at least one worker')
  const system = 'system' in payload && payload.system && typeof payload.system === 'object'
    ? payload.system as Record<string, unknown>
    : null
  return { workers, system }
}

type ProgressUpdate = (stage: string, progress: number) => void

export async function transcribeFile(
  path: string,
  outputPath: string,
  baseUrl: string,
  update: ProgressUpdate,
): Promise<void> {
  const form = new FormData()
  form.append('file', createReadStream(path), { filename: basename(path), contentType: 'audio/mp4' })
  let response: Awaited<ReturnType<typeof request>>
  try {
    response = await request(`${baseUrl.replace(/\/$/, '')}/transcribe`, {
      method: 'POST',
      headers: { ...form.getHeaders(), accept: 'text/event-stream' },
      body: form,
      headersTimeout: 60_000,
      bodyTimeout: 60_000,
    })
  } catch (error) {
    throw new BackendUnavailable(error instanceof Error ? error.message : String(error))
  }

  if (response.statusCode >= 500) {
    response.body.resume()
    throw new BackendUnavailable(`HTTP ${response.statusCode}`)
  }
  if (response.statusCode >= 400) {
    const details = await response.body.text()
    throw new Error(`HTTP ${response.statusCode}: ${details.slice(0, 500)}`)
  }

  const decoder = new StringDecoder('utf8')
  let buffered = ''
  let transcript: string | undefined
  const consumeLine = (line: string) => {
    if (!line.startsWith('data: ')) return
    const message: unknown = JSON.parse(line.slice(6))
    if (!message || typeof message !== 'object' || !('status' in message)) return
    const status = message.status
    if (status === 'preparing') update('Loading model', 0)
    if (status === 'model_download') {
      update('Downloading model', numberField(message, 'percent'))
    }
    if (status === 'processing') {
      update(stringField(message, 'stage') ?? 'Transcribing', numberField(message, 'percent'))
    }
    if (status === 'completed' && 'text' in message && typeof message.text === 'string') {
      transcript = message.text
      update('Saving transcript', 100)
    }
    if (status === 'error') {
      const detail = 'message' in message && typeof message.message === 'string' ? message.message : 'Transcription failed'
      throw new TranscriptionFailed(detail)
    }
  }

  try {
    for await (const chunk of response.body) {
      buffered += decoder.write(Buffer.from(chunk))
      const lines = buffered.split(/\r?\n/)
      buffered = lines.pop() ?? ''
      for (const line of lines) consumeLine(line)
    }
    buffered += decoder.end()
    if (buffered) consumeLine(buffered)
  } catch (error) {
    if (error instanceof TranscriptionFailed) throw error
    throw new BackendUnavailable(error instanceof Error ? error.message : String(error))
  }

  if (transcript === undefined) throw new BackendUnavailable('Backend closed the progress stream before completing')
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${transcript.trim()}\n`, 'utf8')
}

function numberField(value: object, field: string): number {
  const candidate = (value as Record<string, unknown>)[field]
  return typeof candidate === 'number' ? candidate : 0
}

function stringField(value: object, field: string): string | null {
  const candidate = (value as Record<string, unknown>)[field]
  return typeof candidate === 'string' ? candidate : null
}
