import { SPEECH_RATE, encodeWav, resample } from './wav.ts'

/*
 * On lit le son brut avec un AudioWorklet au lieu de MediaRecorder : ce dernier a des bugs connus
 * dans les apps ajoutées à l'écran d'accueil de l'iPhone, et ne produit pas de WAV.
 */

export interface Recording {
  wav: Blob
  durationMs: number
  sampleRate: number
  /** Part du son attendu réellement reçue, de 0 à 1. */
  received: number
  peak: number
  /** Vrai si une voix se détache du silence. */
  heard: boolean
  wakeLock: boolean
  interruptions: string[]
}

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

const rms = (block: Float32Array) => {
  let sum = 0
  for (const sample of block) sum += sample * sample
  return Math.sqrt(sum / block.length)
}

export class MicCapture {
  private blocks: Float32Array[] = []
  private levels: number[] = []
  private startedAt = 0
  private lastBlockAt = 0
  private interruptions: string[] = []
  private cleanups: (() => void)[] = []
  private wakeLock: WakeLockSentinel | null = null
  private hadWakeLock = false
  private context: AudioContext
  private onLevel: (level: number) => void

  private constructor(context: AudioContext, onLevel: (level: number) => void) {
    this.context = context
    this.onLevel = onLevel
  }

  /** À appeler directement dans un geste (toucher un bouton), sinon iOS garde le son bloqué. */
  static async start(onLevel: (level: number) => void): Promise<MicCapture> {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode)
      throw new MicError('unsupported', 'getUserMedia ou AudioWorklet absent')

    setAudioSession('play-and-record')
    const context = new AudioContext()
    const capture = new MicCapture(context, onLevel)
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
      this.levels.push(level)
      this.onLevel(level)
    }
    this.cleanups.push(() => {
      node.port.onmessage = null
      source.disconnect()
    })

    const track = stream.getAudioTracks()[0]
    this.listen(track, 'ended', () => this.note('micro coupé par le téléphone'))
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

  private listen(target: EventTarget | undefined, type: string, handler: () => void) {
    target?.addEventListener(type, handler)
    this.cleanups.push(() => target?.removeEventListener(type, handler))
  }

  private note(event: string) {
    this.interruptions.push(`${Math.round(this.elapsedMs / 1000)} s : ${event}`)
  }

  private async firstBlock() {
    const deadline = performance.now() + 4000
    while (!this.blocks.length) {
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

    const samples = new Float32Array(this.blocks.reduce((total, block) => total + block.length, 0))
    let offset = 0
    for (const block of this.blocks) {
      samples.set(block, offset)
      offset += block.length
    }
    const durationMs = (samples.length / sampleRate) * 1000
    // Le dernier bloc en cours de remplissage n'est pas une perte.
    const pending = Math.min(blockMs, performance.now() - this.lastBlockAt)
    let peak = 0
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample))

    const sorted = [...this.levels].sort((a, b) => a - b)
    const loud = sorted[Math.floor(sorted.length * 0.9)] ?? 0
    return {
      wav: encodeWav(resample(samples, sampleRate, SPEECH_RATE), SPEECH_RATE),
      durationMs,
      sampleRate,
      received: Math.min(1, durationMs / Math.max(1, elapsed - pending)),
      peak,
      heard: loud > 0.006,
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
