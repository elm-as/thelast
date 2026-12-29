import { useState } from 'react'
import { Link } from 'react-router'
import type { Attempt, Point, Verdict } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { plural } from '../format.ts'
import { useRecitation } from '../useRecitation.ts'
import { VERDICT_LABEL } from '../verdicts.ts'
import { LoadError } from './Notice.tsx'
import { Marks } from './Marks.tsx'
import { Recorder } from './Recorder.tsx'
import { SpeakButton } from './SpeakButton.tsx'

type DrillPoint = Point & { courseName?: string }

/** Une question à la fois : elle répond à voix haute, puis voit ce qu'il fallait dire. */
export function Drill({ points, backTo, backLabel }: { points: DrillPoint[]; backTo: string; backLabel: string }) {
  const [index, setIndex] = useState(0)
  const [verdicts, setVerdicts] = useState<Verdict[]>([])
  const point = points[index]

  if (!point) {
    const acquired = verdicts.filter((verdict) => verdict === 'acquis').length
    return (
      <section className="stack">
        <h1 className="title">{acquired === points.length ? 'Tout est acquis' : `${acquired} sur ${points.length} acquis`}</h1>
        <Marks marks={verdicts} />
        <p className="lead">{acquired === points.length
          ? 'Ces points reviendront dans quelques jours, pour vérifier que ça tient.'
          : `${plural(points.length - acquired, 'point reviendra', 'points reviendront')} demain dans Réviser.`}</p>
        <Link to={backTo} className="button button-primary">{backLabel}</Link>
      </section>
    )
  }
  return (
    <Question key={point.id} point={point} position={`${index + 1} sur ${points.length}`} last={index === points.length - 1}
      onNext={(verdict) => {
        setVerdicts([...verdicts, verdict])
        setIndex(index + 1)
        window.scrollTo(0, 0)
      }} />
  )
}

function Question({ point, position, last, onNext }: { point: DrillPoint; position: string; last: boolean; onNext: (verdict: Verdict) => void }) {
  const [hint, setHint] = useState(false)
  const [attemptId, setAttemptId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const recitation = useRecitation({ pointId: point.id }, setAttemptId)

  const skip = async () => {
    try {
      setAttemptId((await api<{ id: string }>('/attempts', 'POST', { pointId: point.id, skip: true })).id)
    } catch (problem) {
      setError((problem as Error).message)
    }
  }

  return (
    <section className="stack">
      <p className="question-place"><span>{position}</span>{point.courseName && <span>{point.courseName}</span>}</p>
      <div className="question-card">
        <h1>{point.question}</h1>
        <SpeakButton text={point.question} label="Écouter la question" />
      </div>
      {attemptId ? (
        <Answer attemptId={attemptId} point={point} last={last} onNext={onNext} />
      ) : (
        <>
          {hint && <p className="tip">{point.hint}</p>}
          {error && <p className="field-error" role="alert">{error}</p>}
          <Recorder recitation={recitation} label="Répondre à voix haute" />
          {recitation.stage.name === 'ready' && (
            <div className="pair">
              {point.hint && !hint && <button className="button button-quiet" onClick={() => setHint(true)}>Un indice</button>}
              <button className="button button-quiet" onClick={skip}>Je ne sais pas</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Answer({ attemptId, point, last, onNext }: { attemptId: string; point: DrillPoint; last: boolean; onNext: (verdict: Verdict) => void }) {
  const { data: attempt, error, reload } = useData<Attempt>(`/attempts/${attemptId}`, (value) => value.state === 'grading')
  if (!attempt) return error ? <LoadError message={error.message} onRetry={reload} /> : <Checking />
  if (attempt.state === 'grading' || attempt.state === 'recording') return <Checking />

  const result = attempt.results[0]
  const verdict = result?.verdict ?? 'a_verifier'
  return (
    <>
      {attempt.state === 'failed' ? <p className="tip">{attempt.error}</p> : (
        <p className="verdict-line" role="status"><span className={`tag verdict-${verdict}`}>{VERDICT_LABEL[verdict]}</span>{result?.missing && <span>{result.missing}</span>}</p>
      )}
      <div className="answer">
        <div className="answer-head"><h2>Ce qu’il fallait dire</h2><SpeakButton text={point.expected} label="Écouter la réponse" /></div>
        <p>{point.expected}</p>
      </div>
      {attempt.transcript && <p className="hint">Tu as dit : « {attempt.transcript} »</p>}
      <button className="button button-primary button-large" onClick={() => onNext(verdict)}>{last ? 'Terminer' : 'Question suivante'}</button>
    </>
  )
}

const Checking = () => <div className="waiting" role="status"><span className="wait-stroke" />Je compare avec ton cours…</div>
