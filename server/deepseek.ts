import { config } from './config.ts'

export class DeepSeekError extends Error {}

/** https://api-docs.deepseek.com/guides/asr : WAV 16 bits, 120 s et 8 Mio au plus, sans réglage de langue. */
export async function transcribe(wav: ArrayBuffer): Promise<{ text: string; durationMs: number }> {
  const form = new FormData()
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'voix.wav')

  const response = await fetch(`${config.deepseekUrl}/v1/tools/asr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.deepseekKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  }).catch((error: unknown) => {
    console.error('DeepSeek injoignable :', error)
    throw new DeepSeekError('La transcription ne répond pas. Réessaie dans un instant.')
  })

  if (!response.ok) {
    console.error('DeepSeek ASR', response.status, (await response.text()).slice(0, 500))
    throw new DeepSeekError(
      response.status === 401 ? 'La clé DeepSeek est refusée.'
      : response.status === 402 ? 'Le crédit DeepSeek est épuisé.'
      : response.status === 429 ? 'Trop de demandes en même temps. Réessaie dans une minute.'
      : 'La transcription a échoué. Réessaie dans un instant.',
    )
  }
  const result = (await response.json()) as { text?: string; duration_ms?: number }
  return { text: result.text ?? '', durationMs: result.duration_ms ?? 0 }
}
