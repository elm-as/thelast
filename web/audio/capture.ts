import { quietestCut } from '../../shared/audio.ts'
import { SPEECH_RATE, encodeWav, resample } from './wav.ts'

/*
 * On lit le son brut avec un AudioWorklet au lieu de MediaRecorder : ce dernier a des bugs connus
 * dans les apps ajoutées à l'écran d'accueil de l'iPhone, et ne produit pas de WAV.
 */

export interface Recording {
  /** Tout le son, ou le dernier morceau si les précédents sont déjà partis. */
  wav: Blob
  durationMs: number
  sampleRate: number
  /** Part du son attendu réellement reçue, de 0 à 1. */
  received: number
  peak: number
  /** Vrai si une voix se détache du silence, dans `wav`. */
  heard: boolean
  wakeLock: boolean
  interruptions: string[]
}

export interface CaptureEvents {
  onLevel: (level: number) => void
  /** Si présent, le son part par morceaux de 25 à 45 s au lieu d'attendre la fin. */
  onChunk?: (wav: Blob) => void
  /** Le téléphone a repris le micro (appel, autre app) : plus rien ne sera enregistré. */
  onLost?: () => void
}

const CHUNK_MIN_S = 25
const CHUNK_MAX_S = 45
/** En dessous, c'est du silence. */
export const VOICE_LEVEL = 0.006

export type MicProblem = 'refused' | 'missing' | 'busy' | 'unsupported'

export class MicError extends Error {
  problem: MicProblem
  constructor(problem: MicProblem, detail: string) {
    super(detail)
    this.problem = problem
  }
}

/** Réglage propre à Safari : sans lui, la réécoute peut sortir par l'écouteur au lieu du haut-parleur. */
function setAudioSession(type: 'play-and-record' | 'playback') {
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (session) session.type = type
}

/** Vrai si une voix se détache pendant au moins quelques blocs. */
const isVoice = (levels: number[]) => levels.filter((level) => level > VOICE_LEVEL).length >= 6

const rms = (block: Float32Array) => {
  let sum = 0
  for (const sample of block) sum += sample * sample
  return Math.sqrt(sum / block.length)
}

export class MicCapture {
  private blocks: Float32Array[] = []
  /** Volume de chaque bloc gardé dans `blocks`. */
  private pendingLevels: number[] = []
  private levels: number[] = []
  private samples = 0
  private peak = 0
  private startedAt = 0
  private lastBlockAt = 0
  private interruptions: string[] = []
  private cleanups: (() => void)[] = []
  private wakeLock: WakeLockSentinel | null = null
  private hadWakeLock = false
  private context: AudioContext
  private events: CaptureEvents

  private constructor(context: AudioContext, events: CaptureEvents) {
    this.context = context
    this.events = events
  }

  /** À appeler directement dans un geste (toucher un bouton), sinon iOS garde le son bloqué. */
  static async start(events: CaptureEvents): Promise<MicCapture> {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode)
      throw new MicError('unsupported', 'getUserMedia ou AudioWorklet absent')

    setAudioSession('play-and-record')
    const context = new AudioContext()
    const capture = new MicCapture(context, events)
    capture.cleanups.push(() => void context.close().catch(() => {}))
    try {
      void context.resume()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      capture.cleanups.push(() => stream.getTracks().forEach((track) => track.stop()))
      await context.audioWorklet.addModule('/capture-worklet.js')
      await context.resume()
      capture.connect(stream)
      await capture.firstBlock()
      await capture.keepScreenOn()
      return capture
    } catch (error) {
      capture.dispose()
      if (error instanceof MicError) throw error
      const { name, message } = error as Error
      throw new MicError(
        name === 'NotAllowedError' ? 'refused' : name === 'NotFoundError' ? 'missing' : 'busy',
        `${name}: ${message}`,
      )
    }
  }

  private connect(stream: MediaStream) {
    const source = this.context.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(this.context, 'capture', { channelCount: 1, channelCountMode: 'explicit' })
    const silent = this.context.createGain()
    silent.gain.value = 0
    // Safari n'exécute le nœud que s'il est relié à la sortie : on le relie, volume à zéro.
    source.connect(node).connect(silent).connect(this.context.destination)

    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      const now = performance.now()
      if (!this.startedAt) this.startedAt = now - (data.length / this.context.sampleRate) * 1000
      this.lastBlockAt = now
      this.blocks.push(data)
      const level = rms(data)
      this.pendingLevels.push(level)
      this.levels.push(level)
      this.samples += data.length
      for (const sample of data) this.peak = Math.max(this.peak, Math.abs(sample))
      this.events.onLevel(level)
      this.sendChunk(data.length / this.context.sampleRate)
    }
    this.cleanups.push(() => {
      node.port.onmessage = null
      source.disconnect()
    })

    const track = stream.getAudioTracks()[0]
    this.listen(track, 'ended', () => {
      this.note('micro coupé par le téléphone')
      this.events.onLost?.()
    })
    this.listen(track, 'mute', () => this.note('micro mis en sourdine'))
    this.listen(this.context, 'statechange', () => {
      if (this.context.state === 'running' || this.context.state === 'closed') return
      this.note(`son interrompu (${this.context.state})`)
      void this.context.resume().catch(() => {})
    })
    this.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.note('app passée en arrière-plan ou écran verrouillé')
      else {
        void this.context.resume().catch(() => {})
        void this.keepScreenOn()
      }
    })
  }

  private sendChunk(blockSeconds: number) {
    if (!this.events.onChunk || this.blocks.length * blockSeconds < CHUNK_MAX_S) return
    const cut = quietestCut(this.pendingLevels, Math.floor(CHUNK_MIN_S / blockSeconds), this.pendingLevels.length)
    const blocks = this.blocks.splice(0, cut)
    const heard = isVoice(this.pendingLevels.splice(0, cut))
    if (heard) this.events.onChunk(this.toWav(blocks))
  }

  private toWav(blocks: Float32Array[]) {
    const samples = new Float32Array(blocks.reduce((total, block) => total + block.length, 0))
    let offset = 0
    for (const block of blocks) {
      samples.set(block, offset)
      offset += block.length
    }
    return encodeWav(resample(samples, this.context.sampleRate, SPEECH_RATE), SPEECH_RATE)
  }

  private listen(target: EventTarget | undefined, type: string, handler: () => void) {
    target?.addEventListener(type, handler)
    this.cleanups.push(() => target?.removeEventListener(type, handler))
  }

  private note(event: string) {
    this.interruptions.push(`${Math.round(this.elapsedMs / 1000)} s : ${event}`)
  }

  private async firstBlock() {
    const deadline = performance.now() + 4000
    while (!this.samples) {
      if (performance.now() > deadline)
        throw new MicError('busy', `aucun son reçu en 4 s (contexte ${this.context.state})`)
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  }

  private async keepScreenOn() {
    try {
      const lock = await navigator.wakeLock?.request('screen')
      if (!lock) return
      if (this.context.state === 'closed') return void lock.release()
      this.wakeLock = lock
      this.hadWakeLock = true
    } catch {
      // Refusé en mode économie d'énergie : l'enregistrement marche quand même, le rapport le signale.
    }
  }

  get elapsedMs() {
    return this.startedAt ? performance.now() - this.startedAt : 0
  }

  async stop(): Promise<Recording> {
    const elapsed = this.elapsedMs
    const sampleRate = this.context.sampleRate
    const blockMs = this.blocks.length ? (this.blocks[0]!.length / sampleRate) * 1000 : 0
    this.dispose()

    const durationMs = (this.samples / sampleRate) * 1000
    // Le dernier bloc en cours de remplissage n'est pas une perte.
    const pending = Math.min(blockMs, performance.now() - this.lastBlockAt)
    return {
      wav: this.toWav(this.blocks),
      durationMs,
      sampleRate,
      received: Math.min(1, durationMs / Math.max(1, elapsed - pending)),
      peak: this.peak,
      heard: isVoice(this.pendingLevels),
      wakeLock: this.hadWakeLock,
      interruptions: this.interruptions,
    }
  }

  dispose() {
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup()
    void this.wakeLock?.release().catch(() => {})
    this.wakeLock = null
    setAudioSession('playback')
  }
}
