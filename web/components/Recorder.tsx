import { useCallback, useEffect, useState } from 'react'
import { VOICE_LEVEL, type MicCapture } from '../audio/capture.ts'
import type { useRecitation } from '../useRecitation.ts'
import { Dialog } from './Dialog.tsx'
import { Icon } from './Icon.tsx'
import { MicFailed } from './MicFailed.tsx'
import { VoiceStroke } from './VoiceStroke.tsx'

const PAGE_MS = 36_000

type Recitation = ReturnType<typeof useRecitation>

/** Le bas de l'écran pendant toute une récitation : commencer, parler, envoyer, réessayer. */
export function Recorder({ recitation, label }: { recitation: Recitation; label: string }) {
  const { leaving, stage } = recitation
  return (
    <div className="recorder">
      <Controls recitation={recitation} label={label} />
      {leaving && (
        <Dialog title="Abandonner ta récitation ?" action="Abandonner" keep={stage.name === 'recording' ? 'Continuer' : 'La garder'} onConfirm={leaving.leave} onClose={leaving.stay}>
          <p>Ce que tu viens de dire sera perdu.{stage.name === 'recording' && ' Le micro tourne encore, tu peux continuer.'}</p>
        </Dialog>
      )}
    </div>
  )
}

function Controls({ recitation, label }: { recitation: Recitation; label: string }) {
  const { stage, start, finish, cancel, resend } = recitation
  switch (stage.name) {
    case 'ready':
    case 'starting':
      return (
        <button className="button button-primary button-large" onClick={start} disabled={stage.name === 'starting'}>
          <Icon name="micro" />{stage.name === 'starting' ? 'Ouverture du micro…' : label}
        </button>
      )
    case 'recording':
      return <Live capture={stage.capture} levels={stage.levels} onFinish={finish} onCancel={cancel} />
    case 'sending':
      return <div className="waiting" role="status"><span className="wait-stroke" />Envoi de ta voix…</div>
    case 'mic':
      return <MicFailed problem={stage.problem} onRetry={start} />
    case 'silent':
      return (
        <section className="stack" role="alert">
          <p className="tip">Je n’ai rien entendu. Rapproche le téléphone et parle un peu plus fort.</p>
          <button className="button button-primary button-large" onClick={start}><Icon name="micro" />Recommencer</button>
        </section>
      )
    case 'unsent':
      return (
        <section className="stack" role="alert">
          <p className="tip">{stage.message} Ta récitation est gardée : ne ferme pas l’app et renvoie-la.</p>
          <button className="button button-primary button-large" onClick={resend}>Renvoyer</button>
          <button className="button button-small button-plain" onClick={cancel}>Abandonner</button>
        </section>
      )
  }
}

function Live({ capture, levels, onFinish, onCancel }: { capture: MicCapture; levels: number[]; onFinish: () => void; onCancel: () => void }) {
  const [elapsed, setElapsed] = useState(0)
  const [silent, setSilent] = useState(false)
  const readElapsed = useCallback(() => capture.elapsedMs, [capture])

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsed(capture.elapsedMs)
      // Chercher ses mots est normal : on ne s'inquiète qu'après 12 secondes sans un son.
      setSilent(capture.elapsedMs > 12_000 && Math.max(...levels.slice(-280)) < VOICE_LEVEL)
    }, 250)
    return () => clearInterval(timer)
  }, [capture, levels])

  const minutes = Math.floor(elapsed / 60_000)
  const rest = String(Math.floor(elapsed / 1000) % 60).padStart(2, '0')
  return (
    <div className="action-bar">
      <VoiceStroke levels={levels} maxMs={PAGE_MS} elapsed={readElapsed} />
      <p className="recording-status" role="status">{silent ? 'Je n’entends plus rien. Tu es toujours là ?' : 'Je t’écoute'}</p>
      <button className="button button-primary button-large" onClick={onFinish} disabled={elapsed < 1500}>
        <span className="stop-square" />J’ai fini<span className="timer">{minutes}:{rest}</span>
      </button>
      <button className="button button-small button-plain" onClick={onCancel}>Abandonner</button>
    </div>
  )
}
