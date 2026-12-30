import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { locate } from '../../shared/match.ts'
import type { Attempt, Result, Verdict } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Drill } from '../components/Drill.tsx'
import { Icon } from '../components/Icon.tsx'
import { Marks } from '../components/Marks.tsx'
import { LoadError } from '../components/Notice.tsx'
import { SpeakButton } from '../components/SpeakButton.tsx'
import { plural } from '../format.ts'
import { TO_REWORK, VERDICT_LABEL } from '../verdicts.ts'

export function AttemptScreen() {
  const { id = '' } = useParams()
  const { data: attempt, error, reload } = useData<Attempt>(`/attempts/${id}`, (value) => value.state === 'grading')
  const [problem, setProblem] = useState('')

  const grade = async () => {
    setProblem('')
    await api(`/attempts/${id}/finish`, 'POST').then(reload, (failure: Error) => setProblem(failure.message))
  }

  if (!attempt) return <div className="screen screen-narrow">{error && <LoadError message={error.message} onRetry={reload} />}</div>
  if (attempt.state === 'grading')
    return (
      <div className="screen screen-narrow mic-wait" role="status">
        <span className="wait-stroke" />
        <p>Je compare avec ton cours…</p>
        <p className="hint">Ça peut prendre une minute. Tu peux quitter l’app, le résultat t’attendra dans cette partie.</p>
      </div>
    )

  const back = `/cours/${attempt.courseId}/partie/${attempt.sectionId}`
  return (
    <div className="screen screen-narrow">
      <Link to={back} className="back"><Icon name="retour" size={20} />{attempt.title}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {attempt.state === 'done' ? <Correction attempt={attempt} back={back} /> : (
        <div className="stack">
          <h1 className="title">Récitation à corriger</h1>
          <p className="lead">{attempt.error ?? 'Elle a été interrompue, mais ce que tu avais dit est gardé.'}</p>
          {attempt.transcript && <div className="code-page"><p>{attempt.transcript}</p></div>}
          {problem && <p className="field-error" role="alert">{problem}</p>}
          {attempt.transcript && <button className="button button-primary button-large" onClick={grade}>Corriger ce que j’ai dit</button>}
          <Link to={`${back}/reciter`} className="button button-quiet">Réciter à nouveau</Link>
        </div>
      )}
    </div>
  )
}

function Correction({ attempt, back }: { attempt: Attempt; back: string }) {
  const { results, transcript } = attempt
  const acquired = results.filter((result) => result.verdict === 'acquis')
  const rework = TO_REWORK.flatMap((verdict) => results.filter((result) => result.verdict === verdict))

  return (
    <div className="stack">
      <h1 className="title">{rework.length ? `${acquired.length} sur ${results.length} acquis` : 'Tu as tout dit'}</h1>
      <Marks marks={results.map((result) => result.verdict)} />
      {rework.length ? (
        <>
          <Link to="reprise" className="button button-primary button-large"><Icon name="micro" />Reprendre {rework.length > 1 ? `les ${rework.length} points` : 'ce point'}</Link>
          <section className="group">
            <h2>Ce qui manque</h2>
            <ul className="sheet cards">{rework.map((result) => <Missing key={result.point.id} result={result} back={back} />)}</ul>
          </section>
        </>
      ) : <p className="lead">Les {results.length} points y sont. Ils reviendront dans quelques jours, pour vérifier que ça tient.</p>}

      <section className="group">
        <h2>Ce que tu as dit</h2>
        <div className="code-page"><p><Spoken transcript={transcript} results={results} /></p></div>
        <Legend results={results} />
      </section>

      {!!acquired.length && (
        <section className="group">
          <h2>{plural(acquired.length, 'point acquis', 'points acquis')}</h2>
          <ul className="sheet rows">{acquired.map(({ point }) => <li key={point.id} className="row"><span>{point.title}</span><Icon name="ok" size={20} /></li>)}</ul>
        </section>
      )}
      <Link to={back} className="button button-quiet">Revenir à la partie</Link>
    </div>
  )
}

function Missing({ result: { point, verdict, missing }, back }: { result: Result; back: string }) {
  const [shown, setShown] = useState(false)
  return (
    <li className="card">
      <span className={`tag verdict-${verdict}`}>{VERDICT_LABEL[verdict]}</span>
      <h3>{point.title}</h3>
      {missing && <p className="card-note">{missing}</p>}
      {shown ? (
        <>
          <div className="answer"><div className="answer-head"><h4>Ce qu’il fallait dire</h4><SpeakButton text={point.expected} label="Écouter la réponse" /></div><p>{point.expected}</p></div>
          <p className="card-foot"><span>Ce n’est pas ce que dit ton cours ?</span><Link to={`${back}/point/${point.id}`} aria-label={`Modifier : ${point.title}`}>Modifier</Link></p>
        </>
      ) : <button className="button button-quiet button-small" onClick={() => setShown(true)}>Voir ce qu’il fallait dire</button>}
    </li>
  )
}

/** Sa transcription, avec chaque passage surligné selon ce qu'il prouve. */
function Spoken({ transcript, results }: { transcript: string; results: Result[] }) {
  const pieces = useMemo(() => {
    const found = results
      .flatMap(({ evidence, verdict }) => {
        const place = evidence && locate(transcript, evidence)
        return place ? [{ ...place, verdict }] : []
      })
      .sort((a, b) => a.start - b.start)
    const output: { text: string; verdict: Verdict | null }[] = []
    let cursor = 0
    for (const { start, end, verdict } of found) {
      if (end <= cursor) continue
      const from = Math.max(start, cursor)
      output.push({ text: transcript.slice(cursor, from), verdict: null }, { text: transcript.slice(from, end), verdict })
      cursor = end
    }
    return [...output, { text: transcript.slice(cursor), verdict: null }]
  }, [transcript, results])
  return pieces.map(({ text, verdict }, index) => verdict ? <mark key={index} className={`said verdict-${verdict}`}>{text}</mark> : <span key={index}>{text}</span>)
}

function Legend({ results }: { results: Result[] }) {
  const used = (['acquis', 'incomplet', 'faux', 'a_verifier'] as Verdict[]).filter((verdict) => results.some((result) => result.verdict === verdict && result.evidence))
  if (!used.length) return null
  return <p className="legend">{used.map((verdict) => <span key={verdict}><span className={`mark verdict-${verdict}`} />{VERDICT_LABEL[verdict]}</span>)}</p>
}

export function RetryScreen() {
  const { id = '' } = useParams()
  const { data: attempt, error, reload } = useData<Attempt>(`/attempts/${id}`)
  const points = useMemo(
    () => TO_REWORK.flatMap((verdict) => attempt?.results.filter((result) => result.verdict === verdict) ?? []).map((result) => result.point),
    [attempt],
  )
  const back = attempt ? `/cours/${attempt.courseId}/partie/${attempt.sectionId}` : '/'
  return (
    <div className="screen screen-narrow">
      <Link to={`/recitations/${id}`} className="back"><Icon name="retour" size={20} />Correction</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {attempt && <Drill points={points} backTo={back} backLabel="Revenir à la partie" />}
    </div>
  )
}
