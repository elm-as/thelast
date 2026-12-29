import { spawn } from 'node:child_process'
import { quietestCut, wavHeader } from '../shared/audio.ts'

const RATE = 16_000
const WINDOW = RATE / 50
const WINDOW_BYTES = WINDOW * 2
const MIN_WINDOWS = 80 * 50
const MAX_WINDOWS = 112 * 50

export class UnreadableAudio extends Error {}

export interface AudioChunk {
  wav: Uint8Array<ArrayBuffer>
  /** Faux si le morceau est silencieux : inutile de le payer. */
  heard: boolean
}

/** Décode n'importe quel vocal et le rend par morceaux de moins de 2 minutes, sans tout charger en mémoire. */
export async function* audioChunks(path: string): AsyncGenerator<AudioChunk> {
  const ffmpeg = spawn(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-v', 'error', '-nostdin', '-i', path, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'])
  let complaint = ''
  ffmpeg.stderr.on('data', (data: Buffer) => (complaint = (complaint + data.toString()).slice(-400)))
  const ended = new Promise<number>((resolve) => {
    ffmpeg.on('error', (error) => {
      complaint = error.message
      resolve(-1)
    })
    ffmpeg.on('close', (code) => resolve(code ?? -1))
  })

  let buffer = Buffer.alloc(0)
  let produced = false
  try {
    for await (const data of ffmpeg.stdout as AsyncIterable<Buffer>) {
      buffer = Buffer.concat([buffer, data])
      while (buffer.length >= MAX_WINDOWS * WINDOW_BYTES) {
        const levels = windowLevels(buffer, MAX_WINDOWS)
        const cut = quietestCut(levels, MIN_WINDOWS, MAX_WINDOWS)
        yield toChunk(buffer.subarray(0, cut * WINDOW_BYTES))
        produced = true
        buffer = Buffer.from(buffer.subarray(cut * WINDOW_BYTES))
      }
    }
    const code = await ended
    const rest = buffer.subarray(0, buffer.length - (buffer.length % 2))
    if (code !== 0 && !produced && rest.length < WINDOW_BYTES) {
      console.error('ffmpeg', code, complaint)
      throw new UnreadableAudio()
    }
    if (rest.length >= RATE) yield toChunk(rest)
  } finally {
    ffmpeg.kill()
  }
}

function windowLevels(pcm: Buffer, count: number) {
  const levels = new Float32Array(count)
  for (let w = 0; w < count; w++) {
    let sum = 0
    for (let i = 0; i < WINDOW; i++) {
      const sample = pcm.readInt16LE((w * WINDOW + i) * 2) / 32768
      sum += sample * sample
    }
    levels[w] = Math.sqrt(sum / WINDOW)
  }
  return levels
}

function toChunk(pcm: Buffer): AudioChunk {
  const wav = new Uint8Array(44 + pcm.length)
  wav.set(wavHeader(pcm.length, RATE))
  wav.set(pcm, 44)
  const levels = windowLevels(pcm, Math.floor(pcm.length / WINDOW_BYTES))
  const loudWindows = levels.reduce((count, level) => count + (level > 0.004 ? 1 : 0), 0)
  return { wav, heard: loudWindows >= 15 }
}
