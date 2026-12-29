import { config } from './config.ts'
import * as db from './db.ts'

const MODEL = 'deepseek-flash'

/** Le message est affiché tel quel dans l'app. `retry` : une nouvelle tentative a des chances d'aboutir. */
export class DeepSeekError extends Error {
  retry: boolean
  constructor(message: string, retry: boolean) {
    super(message)
    this.retry = retry
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function call(path: string, body: () => BodyInit, headers: Record<string, string>, timeoutMs: number) {
  if (!config.deepseekKey) throw new DeepSeekError('La clé DeepSeek n’est pas encore installée.', false)
  let response: Response
  try {
    response = await fetch(config.deepseekUrl + path, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${config.deepseekKey}` },
      body: body(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    // L'OCR peut répondre 200 puis signaler l'erreur dans le corps.
    const text = await response.text()
    const json = parse(text) as { error?: { message?: string } } | null
    if (response.ok && json && !json.error) return json as unknown
    console.error('DeepSeek', path, response.status, (json?.error?.message ?? text).slice(0, 300))
    throw toError(response.status, json?.error?.message ?? '')
  } catch (error) {
    if (error instanceof DeepSeekError) throw error
    console.error('DeepSeek injoignable', path, (error as Error).name, (error as { cause?: { code?: string } }).cause?.code ?? '')
    throw new DeepSeekError('L’IA ne répond pas. Réessaie dans un instant.', true)
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function toError(status: number, detail: string) {
  if (status === 401) return new DeepSeekError('La clé DeepSeek est refusée.', false)
  if (status === 402) return new DeepSeekError('Le crédit DeepSeek est épuisé.', false)
  if (/password/i.test(detail)) return new DeepSeekError('Ce document est protégé par un mot de passe. Enlève-le et renvoie-le.', false)
  if (/more than 1000 pages/i.test(detail)) return new DeepSeekError('Ce document dépasse 1000 pages. Découpe-le.', false)
  if (status === 429 || status >= 500 || status === 200) return new DeepSeekError('L’IA est très demandée. Réessaie dans une minute.', true)
  return new DeepSeekError('L’IA n’a pas pu lire ce contenu.', false)
}

/** Deux nouvelles tentatives, après 1 s puis 6 s : une coupure brève ou un service chargé. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof DeepSeekError) || !error.retry || attempt === 2) throw error
      await wait(config.retryMs * 6 ** attempt)
    }
  }
}

/** https://api-docs.deepseek.com/guides/asr : WAV 16 bits, 120 s et 8 Mio au plus, langue détectée seule. */
export async function transcribe(wav: Uint8Array<ArrayBuffer>): Promise<string> {
  if (db.audioMsToday() >= config.dailyAudioMinutes * 60_000)
    throw new DeepSeekError('Le plafond de transcription du jour est atteint. Reviens demain.', false)
  const form = () => {
    const data = new FormData()
    data.append('file', new Blob([wav], { type: 'audio/wav' }), 'voix.wav')
    return data
  }
  const result = (await patiently(() => call('/v1/tools/asr', form, {}, 90_000))) as { text?: string; duration_ms?: number }
  db.addAudioMs(result.duration_ms ?? 0)
  return (result.text ?? '').trim()
}

/** https://api-docs.deepseek.com/guides/ocr : le texte de chaque page. */
export async function readPages(file: Blob, name: string): Promise<string[]> {
  const form = () => {
    const data = new FormData()
    data.append('purpose', 'text_recognition')
    data.append('file', file, name)
    return data
  }
  const result = (await patiently(() => call('/v1/tools/ocr', form, {}, 200_000))) as { pages?: { text?: string }[] }
  return (result.pages ?? []).map((page) => cleanOcr(page.text ?? ''))
}

/** La reconnaissance glisse des repères de position dans le texte : on ne garde que les mots. */
export const cleanOcr = (text: string) =>
  text
    .replace(/<｜box｜>.*?<｜\/box｜>/gs, '')
    .replace(/<｜[^｜]*｜>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

type Content = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

interface Ask {
  system: string
  user: Content
  effort: 'none' | 'low' | 'high'
}

interface Completion {
  choices?: { finish_reason?: string; message?: { content?: string | null } }[]
}

async function complete({ system, user, effort }: Ask, json: boolean): Promise<string> {
  if (!db.takeAiCall(config.dailyAiCalls)) throw new DeepSeekError('Le plafond d’IA du jour est atteint. Reviens demain.', false)
  const body = JSON.stringify({
    model: MODEL,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    reasoning_effort: effort,
    max_tokens: 48_000,
    ...(json && { response_format: { type: 'json_object' } }),
  })
  const result = (await call('/chat/completions', () => body, { 'Content-Type': 'application/json' }, 280_000)) as Completion
  const choice = result.choices?.[0]
  const content = choice?.message?.content?.trim()
  // Contenu vide : cas documenté du mode JSON, une nouvelle demande suffit en général.
  if (!content || choice?.finish_reason === 'length') throw new DeepSeekError('L’IA n’a pas terminé sa réponse. Réessaie.', true)
  return content
}

export const askText = (ask: Ask) => patiently(() => complete(ask, false))

export const askJson = (ask: Ask) =>
  patiently(async () => {
    const value = parse(await complete(ask, true))
    if (!value || typeof value !== 'object') throw new DeepSeekError('L’IA a mal répondu. Réessaie.', true)
    return value as Record<string, unknown>
  })
