/** Fréquence envoyée à la transcription : 16 kHz suffit à la voix et tient largement sous 8 Mio pour 2 minutes. */
export const SPEECH_RATE = 16_000

const HALF_WIDTH = 16

/** Change la fréquence avec un filtre passe-bas (sinc fenêtré), sans repliement dans les consonnes. */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input
  const ratio = from / to
  const cutoff = Math.min(1, to / from) * 0.94
  const reach = HALF_WIDTH / cutoff
  const output = new Float32Array(Math.floor(input.length / ratio))

  for (let i = 0; i < output.length; i++) {
    const center = i * ratio
    const first = Math.max(0, Math.ceil(center - reach))
    const last = Math.min(input.length - 1, Math.floor(center + reach))
    let sum = 0
    let weights = 0
    for (let j = first; j <= last; j++) {
      const x = j - center
      const angle = Math.PI * x * cutoff
      const sinc = x === 0 ? 1 : Math.sin(angle) / angle
      const weight = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / reach))
      sum += input[j]! * weight
      weights += weight
    }
    output[i] = weights ? sum / weights : 0
  }
  return output
}

/** WAV mono 16 bits, le format accepté par la transcription. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(44 + i * 2, value * 0x7fff, true)
  }
  return new Blob([view], { type: 'audio/wav' })
}
