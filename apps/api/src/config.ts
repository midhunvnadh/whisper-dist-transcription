import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
dotenv.config({ path: resolve(repoRoot, '.env') })

export const recordingsDirectory = process.env.WHISPER_SOURCE_DIR ?? '/Volumes/Personal Data/Data/Recordings'
export const transcriptsDirectory = resolve(repoRoot, 'client/transcripts')
export const nodeStorePath = process.env.WHISPER_CLIENT_STATE ?? resolve(repoRoot, 'client/.state/nodes.json')
