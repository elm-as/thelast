import { createReadStream, createWriteStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeStream } from 'node:stream/web'
import { MAX_FILE_BYTES, type DocKind } from '../shared/types.ts'
import { filesDir } from './db.ts'

export interface FileType {
  kind: DocKind
  mime: string
}

export class TooLarge extends Error {}

export const filePath = (id: string) => join(filesDir, id)

/** Reconnaît le type d'après le contenu, jamais d'après ce qu'annonce le téléphone. */
export function detectType(head: Uint8Array, name: string): FileType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  const starts = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte)
  const ext = name.toLowerCase().split('.').at(-1) ?? ''

  if (ascii(0, 5) === '%PDF-') return { kind: 'pdf', mime: 'application/pdf' }
  if (starts(0xff, 0xd8, 0xff)) return { kind: 'photo', mime: 'image/jpeg' }
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { kind: 'photo', mime: 'image/png' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'photo', mime: 'image/webp' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { kind: 'vocal', mime: 'audio/wav' }
  if (ascii(0, 4) === 'OggS') return { kind: 'vocal', mime: 'audio/ogg' }
  if (ascii(0, 3) === 'ID3') return { kind: 'vocal', mime: 'audio/mpeg' }
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (/^(heic|heix|hevc|mif1|msf1)$/.test(brand)) return { kind: 'photo', mime: 'image/heic' }
    if (brand.startsWith('M4A') || ext === 'm4a') return { kind: 'vocal', mime: 'audio/mp4' }
    return null
  }
  // Trame MPEG audio : couche III (mp3) seulement.
  if (head[0] === 0xff && (head[1]! & 0xe6) === 0xe2) return { kind: 'vocal', mime: 'audio/mpeg' }
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    if (ext === 'docx')
      return { kind: 'texte', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
    if (ext === 'pptx')
      return { kind: 'texte', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
  }
  return null
}

export async function saveUpload(id: string, body: ReadableStream<Uint8Array>, name: string) {
  const path = filePath(id)
  let size = 0
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      done(size > MAX_FILE_BYTES ? new TooLarge() : null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(body as unknown as NodeStream), limit, createWriteStream(path))
    const handle = await open(path)
    const head = new Uint8Array(16)
    await handle.read(head, 0, 16, 0)
    await handle.close()
    const type = detectType(head, name)
    if (!type) await removeFile(id)
    return { size, type }
  } catch (error) {
    await removeFile(id)
    throw error
  }
}

export const removeFile = (id: string) => rm(filePath(id), { force: true })

/** Safari refuse de lire un son si le serveur ne sait pas répondre par morceaux (Range). */
export async function sendFile(id: string, mime: string, name: string, range: string | undefined) {
  const info = await stat(filePath(id)).catch(() => null)
  if (!info) return null
  const inline = /^(application\/pdf|image\/|audio\/)/.test(mime)
  const headers: Record<string, string> = {
    'Content-Type': mime,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  }
  const wanted = range?.match(/^bytes=(\d*)-(\d*)$/)
  let start = 0
  let end = info.size - 1
  let status = 200
  if (wanted && (wanted[1] || wanted[2])) {
    if (wanted[1]) {
      start = Number(wanted[1])
      if (wanted[2]) end = Math.min(end, Number(wanted[2]))
    } else start = Math.max(0, info.size - Number(wanted[2]))
    if (start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
    }
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
  }
  headers['Content-Length'] = String(end - start + 1)
  const stream = Readable.toWeb(createReadStream(filePath(id), { start, end }))
  return new Response(stream as unknown as ReadableStream, { status, headers })
}
