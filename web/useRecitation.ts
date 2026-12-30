import { useCallback, useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'
import { api } from './api.ts'
import { MicCapture, type MicError, type MicProblem } from './audio/capture.ts'

const MAX_MS = 20 * 60_000

export type Stage =
  | { name: 'ready' }
  | { name: 'starting' }
  | { name: 'recording'; capture: MicCapture; levels: number[] }
  | { name: 'sending' }
  | { name: 'mic'; problem: MicProblem }
  | { name: 'unsent'; message: string }
  | { name: 'silent' }

type Target = { sectionId: string } | { pointId: string }

/** Les morceaux partent un par un pendant qu'elle parle. Un échec réseau ne fait rien perdre : on renvoie. */
class Sender {
  private attempt: string | null = null
  private waiting: { position: number; wav: Blob }[] = []
  private next = 0
  private working: Promise<void> | null = null
  private target: Target

  constructor(target: Target) {
    this.target = target
  }

  get empty() {
    return this.next === 0
  }

  add(wav: Blob) {
    this.waiting.push({ position: this.next++, wav })
    this.flush().catch(() => {})
  }

  flush(): Promise<void> {
    this.working ??= this.drain().finally(() => (this.working = null))
    return this.working
  }

  private async drain() {
    this.attempt ??= (await api<{ id: string }>('/attempts', 'POST', this.target)).id
    while (this.waiting.length) {
      const { position, wav } = this.waiting[0]!
      await api(`/attempts/${this.attempt}/chunks/${position}`, 'POST', wav)
      this.waiting.shift()
    }
  }

  /** Elle abandonne : ce qui est déjà parti ne doit pas revenir comme une récitation à corriger. */
  async discard() {
    this.waiting = []
    await this.working?.catch(() => {})
    if (this.attempt) await api(`/attempts/${this.attempt}`, 'DELETE').catch(() => {})
  }

  async finish(): Promise<string> {
    // Un envoi en cours a pu échouer : on le laisse finir, puis on reprend ce qui reste.
    await this.working?.catch(() => {})
    await this.flush()
    await api(`/attempts/${this.attempt}/finish`, 'POST')
    return this.attempt!
  }
}

export function useRecitation(target: Target, onDone: (attemptId: string) => void) {
  const [stage, setStage] = useState<Stage>({ name: 'ready' })
  const capture = useRef<MicCapture | null>(null)
  const sender = useRef<Sender | null>(null)
  const mounted = useRef(true)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      capture.current?.dispose()
      capture.current = null
    }
  }, [])

  // Pendant qu'elle parle, la barre du bas disparaît : un toucher de travers perdrait la récitation.
  const recording = stage.name === 'recording'
  useEffect(() => {
    document.documentElement.toggleAttribute('data-recording', recording)
    return () => document.documentElement.removeAttribute('data-recording')
  }, [recording])

  const send = useCallback(async () => {
    setStage({ name: 'sending' })
    try {
      const id = await sender.current!.finish()
      if (mounted.current) done.current(id)
    } catch (error) {
      if (mounted.current) setStage({ name: 'unsent', message: (error as Error).message })
    }
  }, [])

  const finish = useCallback(async () => {
    const active = capture.current
    if (!active) return
    capture.current = null
    const last = await active.stop()
    if (last.heard) sender.current!.add(last.wav)
    if (sender.current!.empty) return setStage({ name: 'silent' })
    await send()
  }, [send])

  const start = async () => {
    setStage({ name: 'starting' })
    const levels: number[] = []
    const outbox = new Sender(target)
    sender.current = outbox
    try {
      const active = await MicCapture.start({
        onLevel: (level) => levels.push(level),
        onChunk: (wav) => outbox.add(wav),
        onLost: () => void finish(),
      })
      if (!mounted.current) return active.dispose()
      capture.current = active
      setStage({ name: 'recording', capture: active, levels })
    } catch (error) {
      if (mounted.current) setStage({ name: 'mic', problem: (error as MicError).problem ?? 'busy' })
    }
  }

  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => (capture.current?.elapsedMs ?? 0) > MAX_MS && void finish(), 1000)
    return () => clearInterval(timer)
  }, [recording, finish])

  const drop = () => {
    capture.current?.dispose()
    capture.current = null
    void sender.current?.discard()
    setStage({ name: 'ready' })
  }

  // Tant que sa voix n'est pas arrivée, quitter l'écran la perdrait : on demande d'abord.
  const held = recording || stage.name === 'unsent'
  const [cancelling, setCancelling] = useState(false)
  const blocker = useBlocker(held)
  useEffect(() => {
    if (held) {
      const warn = (event: BeforeUnloadEvent) => event.preventDefault()
      window.addEventListener('beforeunload', warn)
      return () => window.removeEventListener('beforeunload', warn)
    }
    setCancelling(false)
    if (blocker.state === 'blocked') blocker.reset()
  }, [held, blocker])

  const leaving = held && (cancelling || blocker.state === 'blocked') ? {
    stay: () => {
      setCancelling(false)
      if (blocker.state === 'blocked') blocker.reset()
    },
    leave: () => {
      if (blocker.state === 'blocked') blocker.proceed()
      drop()
    },
  } : null

  const cancel = () => (capture.current?.elapsedMs ?? 0) < 5000 && recording ? drop() : setCancelling(true)

  return { stage, start, finish, cancel, resend: send, leaving }
}
