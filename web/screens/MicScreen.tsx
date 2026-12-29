import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { matchReading, tokenize } from '../../shared/match.ts'
import type { MicReport } from '../../shared/types.ts'
import { api } from '../api.ts'
import { MicCapture, MicError, type MicProblem, type Recording } from '../audio/capture.ts'
import { Highlighted } from '../components/Highlighted.tsx'
import { Icon } from '../components/Icon.tsx'
import { ReplayButton } from '../components/ReplayButton.tsx'
import { VoiceStroke } from '../components/VoiceStroke.tsx'
import { deviceId, isIOS, isStandalone, launchId, recordGoodLaunch } from '../device.ts'

const ARTICLES = [
  { number: 'Art. 1382', text: 'Tout fait quelconque de l’homme, qui cause à autrui un dommage, oblige celui par la faute duquel il est arrivé, à le réparer.' },
  { number: 'Art. 1383', text: 'Chacun est responsable du dommage qu’il a causé non seulement par son fait, mais encore par sa négligence ou par son imprudence.' },
]
const READING = ARTICLES.map((article) => article.text).join('\n')
const MAX_MS = 36_000
const MIN_MS = 2_000

interface Result {
  recording: Recording
  url: string
  ok: boolean
  /** null : la transcription n'a pas pu être faite. */
  spoken: string | null
  transcriptError: string | null
  goodLaunches: number
  reportId: string | null
}

type Stage =
  | { name: 'ready' }
  | { name: 'starting' }
  | { name: 'recording'; capture: MicCapture; levels: number[] }
  | { name: 'checking' }
  | { name: 'failed'; problem: MicProblem }
  | { name: 'result'; result: Result }

const saveReport = (report: MicReport) =>
  api<{ id: string }>('/mic-reports', 'POST', report).then(({ id }) => id, () => null)

const baseReport = () => ({
  deviceId: deviceId(), launchId, standalone: isStandalone, userAgent: navigator.userAgent, soundsClear: null,
  wordsTotal: tokenize(READING).length,
})

export function MicScreen() {
  const [stage, setStage] = useState<Stage>({ name: 'ready' })
  const active = useRef<MicCapture | null>(null)
  const mounted = useRef(true)
  const url = useRef<string | null>(null)

  const freeUrl = () => {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
  }
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      active.current?.dispose()
      freeUrl()
    }
  }, [])

  const start = async () => {
    freeUrl()
    setStage({ name: 'starting' })
    const levels: number[] = []
    try {
      const capture = await MicCapture.start((level) => levels.push(level))
      if (!mounted.current) return capture.dispose()
      active.current = capture
      setStage({ name: 'recording', capture, levels })
    } catch (error) {
      const { problem, message } = error as MicError
      if (mounted.current) setStage({ name: 'failed', problem: problem ?? 'busy' })
      void saveReport({
        ...baseReport(), ok: false, sampleRate: 0, durationMs: 0, received: 0, peak: 0, heard: false,
        wakeLock: false, interruptions: [], wordsFound: null, error: `${problem ?? 'inconnu'} : ${message}`,
      })
    }
  }

  const finish = useCallback(async () => {
    const capture = active.current
    if (!capture) return
    active.current = null
    setStage({ name: 'checking' })
    const recording = await capture.stop()

    let spoken: string | null = null
    let transcriptError: string | null = null
    if (recording.heard) {
      try {
        spoken = (await api<{ text: string }>('/transcribe', 'POST', recording.wav)).text
      } catch (error) {
        transcriptError = (error as Error).message
      }
    }
    const reading = spoken === null ? null : matchReading(READING, spoken)
    const ok = recording.heard && recording.received > 0.97 && !recording.interruptions.length
    const goodLaunches = ok ? recordGoodLaunch() : 0
    const { wav, ...facts } = recording
    const reportId = await saveReport({ ...baseReport(), ...facts, ok, wordsFound: reading?.found ?? null, error: null })
    if (!mounted.current) return
    url.current = URL.createObjectURL(wav)
    setStage({ name: 'result', result: { recording, url: url.current, ok, spoken, transcriptError, goodLaunches, reportId } })
  }, [])

  switch (stage.name) {
    case 'ready':
    case 'starting':
      return <Ready starting={stage.name === 'starting'} onStart={start} />
    case 'recording':
      return <RecordingView capture={stage.capture} levels={stage.levels} onFinish={finish} />
    case 'checking':
      return <div className="screen screen-narrow mic-wait" role="status"><span className="wait-stroke" />Vérification de l’enregistrement…</div>
    case 'failed':
      return <Failed problem={stage.problem} onRetry={start} />
    case 'result':
      return <ResultView key={stage.result.url} result={stage.result} onRetry={start} />
  }
}

function Page() {
  return (
    <div className="code-page">
      {ARTICLES.map(({ number, text }) => <p key={number}><b>{number}</b> {text}</p>)}
    </div>
  )
}

function Ready({ starting, onStart }: { starting: boolean; onStart: () => void }) {
  return (
    <div className="screen screen-narrow">
      <h1 className="title">Tester le micro</h1>
      <p className="lead">Lis ces deux articles à voix haute, à ton rythme, comme si tu récitais.</p>
      {isIOS && !isStandalone && (
        <p className="tip">Pour un test fiable, ouvre TheLast depuis l’écran d’accueil. <Link to="/installer">Voir comment l’installer</Link></p>
      )}
      <Page />
      <div className="action-bar">
        <button className="button button-primary button-large" onClick={onStart} disabled={starting}>
          <Icon name="micro" />{starting ? 'Ouverture du micro…' : 'Commencer à lire'}
        </button>
        <p className="hint">{isIOS ? 'Ton iPhone' : 'Le navigateur'} va demander l’accès au micro. Touche « Autoriser ».</p>
      </div>
    </div>
  )
}

function RecordingView({ capture, levels, onFinish }: { capture: MicCapture; levels: number[]; onFinish: () => void }) {
  const [elapsed, setElapsed] = useState(0)
  const [silent, setSilent] = useState(false)
  const readElapsed = useCallback(() => capture.elapsedMs, [capture])

  useEffect(() => {
    const timer = setInterval(() => {
      const now = capture.elapsedMs
      setElapsed(now)
      setSilent(now > 4000 && Math.max(...levels.slice(-60)) < 0.006)
      if (now >= MAX_MS) onFinish()
    }, 200)
    return () => clearInterval(timer)
  }, [capture, levels, onFinish])

  return (
    <div className="screen screen-narrow is-recording">
      <h1 className="visually-hidden">Enregistrement en cours</h1>
      <Page />
      <div className="action-bar">
        <VoiceStroke levels={levels} maxMs={MAX_MS} elapsed={readElapsed} />
        <p className="recording-status" role="status">{silent ? 'Je n’entends rien. Rapproche le téléphone.' : 'Je t’écoute'}</p>
        <button className="button button-primary button-large" onClick={onFinish} disabled={elapsed < MIN_MS}>
          <span className="stop-square" />J’ai fini<span className="timer">{Math.floor(elapsed / 1000)} s</span>
        </button>
      </div>
    </div>
  )
}

const PROBLEMS: Record<MicProblem, { title: string; help: string }> = {
  refused: { title: 'Le micro est bloqué', help: 'Dans les Réglages de l’iPhone, ouvre Apps, puis Safari, puis Micro, et choisis « Autoriser ». Ferme TheLast, rouvre-la et réessaie.' },
  missing: { title: 'Aucun micro trouvé', help: 'Si tu utilises des écouteurs, débranche-les ou reconnecte-les, puis réessaie.' },
  busy: { title: 'Le micro ne répond pas', help: 'Une autre app l’utilise peut-être (appel, vocal, dictée). Ferme-la, ferme aussi TheLast, puis rouvre et réessaie.' },
  unsupported: { title: 'Ce navigateur ne peut pas enregistrer', help: 'Ouvre TheLast avec Safari, sur une version récente d’iOS.' },
}

function Failed({ problem, onRetry }: { problem: MicProblem; onRetry: () => void }) {
  const { title, help } = PROBLEMS[problem]
  return (
    <div className="screen screen-narrow">
      <h1 className="title">{title}</h1>
      <p className="lead">{help}</p>
      <button className="button button-primary" onClick={onRetry}>Réessayer</button>
    </div>
  )
}

function ResultView({ result, onRetry }: { result: Result; onRetry: () => void }) {
  const { recording, ok, spoken, transcriptError, goodLaunches, reportId, url } = result
  const [played, setPlayed] = useState(false)
  const [clear, setClear] = useState<boolean | null>(null)
  const readings = spoken === null ? null : splitReading(spoken)

  const answer = (value: boolean) => {
    setClear(value)
    if (reportId) void api(`/mic-reports/${reportId}`, 'PATCH', { soundsClear: value }).catch(() => {})
  }

  const checks: { label: string; good: boolean; detail: string }[] = [
    { label: 'Ta voix', good: recording.heard, detail: recording.heard ? 'Bien captée' : 'Je n’ai rien entendu. Parle plus près du téléphone.' },
    { label: 'Son complet', good: recording.received > 0.97, detail: recording.received > 0.97 ? 'Rien n’a été perdu' : `Il manque ${Math.round((1 - recording.received) * 100)} % du son.` },
    { label: 'Sans coupure', good: !recording.interruptions.length, detail: recording.interruptions.join(' ; ') || 'Aucune coupure' },
  ]

  const title = !ok || clear === false ? 'Il y a un problème de son' : goodLaunches >= 2 ? 'Ton micro est prêt' : 'Premier test réussi'

  return (
    <div className="screen screen-narrow">
      <h1 className="title" tabIndex={-1} ref={(element) => element?.focus({ preventScroll: true })}>{title}</h1>

      {readings && (
        <>
          <p className="lead">{readings.found} mots reconnus sur {readings.total}.{readings.found < readings.total && ' Les mots non surlignés n’ont pas été entendus.'}</p>
          <div className="code-page">
            {readings.articles.map(({ number, segments }) => <p key={number}><b>{number}</b> <Highlighted segments={segments} /></p>)}
          </div>
        </>
      )}
      {transcriptError && <p className="tip">L’enregistrement est là, mais pas la transcription. {transcriptError}</p>}

      <section className="replay-block">
        <ReplayButton url={url} durationMs={recording.durationMs} onPlayed={() => setPlayed(true)} />
        {played && (
          <div className="question">
            <p>{clear === null ? 'Tu t’entends bien ?' : 'C’est noté, merci.'}</p>
            {clear === null && (
              <div>
                <button className="button button-quiet button-small" onClick={() => answer(false)}>Non, ça grésille</button>
                <button className="button button-quiet button-small" onClick={() => answer(true)}>Oui, c’est net</button>
              </div>
            )}
          </div>
        )}
      </section>

      <ul className="sheet checks">
        {checks.map(({ label, good, detail }) => (
          <li key={label} className={good ? 'check' : 'check check-bad'}>
            <Icon name={good ? 'ok' : 'non'} size={22} /><span><strong>{label}</strong><span>{detail}</span></span>
          </li>
        ))}
      </ul>

      {ok && goodLaunches < 2 && (
        <p className="tip"><strong>Encore une chose.</strong> Ferme complètement TheLast, rouvre-la et refais le test. Sur certains iPhone, le micro ne marche qu’à la première ouverture.</p>
      )}
      <button className={ok ? 'button button-quiet' : 'button button-primary'} onClick={onRetry}>Refaire le test</button>
    </div>
  )
}

/** Compare d'un seul tenant, puis redonne à chaque article ses passages. */
function splitReading(spoken: string) {
  const { found, total, segments } = matchReading(READING, spoken)
  const articles = ARTICLES.map(({ number }) => ({ number, segments: [] as typeof segments }))
  let current = 0
  for (const segment of segments) {
    segment.text.split('\n').forEach((text, index) => {
      if (index > 0) current++
      if (text) articles[current]!.segments.push({ ...segment, text })
    })
  }
  return { found, total, articles }
}
