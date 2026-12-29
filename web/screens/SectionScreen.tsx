import { useState } from 'react'
import { Link, useParams } from 'react-router'
import type { Point, SectionDetail } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { Marks } from '../components/Marks.tsx'
import { LoadError } from '../components/Notice.tsx'
import { SpeakButton } from '../components/SpeakButton.tsx'
import { dayAndTime, plural } from '../format.ts'

export function SectionScreen() {
  const { id = '', sectionId = '' } = useParams()
  const { data, error, reload } = useData<SectionDetail>(`/sections/${sectionId}`)
  const [reading, setReading] = useState(false)

  return (
    <div className="screen screen-narrow">
      <Link to={`/cours/${id}`} className="back"><Icon name="retour" size={20} />{data?.courseName ?? 'Cours'}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {data && (
        <div className="stack">
          <h1 className="title">{data.section.title}</h1>
          <Marks marks={data.section.marks} />
          <p className="lead">{plural(data.points.length, 'point')} à savoir redire{data.section.marks.some(Boolean) && `, ${data.section.marks.filter((mark) => mark === 'acquis').length} acquis`}.</p>
          <Link to="reciter" className="button button-primary button-large"><Icon name="micro" />Réciter cette partie</Link>
          <button className="button button-quiet" aria-expanded={reading} onClick={() => setReading(!reading)}>{reading ? 'Cacher la fiche' : 'Relire la fiche'}</button>
          {reading && <ul className="sheet cards">{data.points.map((point) => <PointCard key={point.id} point={point} onRemoved={reload} />)}</ul>}
          {!!data.attempts.length && (
            <section className="group">
              <h2>Tes récitations</h2>
              <div className="sheet rows">
                {data.attempts.map((attempt) => (
                  <Link key={attempt.id} to={`/recitations/${attempt.id}`} className="row">
                    <span>{dayAndTime(attempt.createdAt)}</span>
                    <span className="row-value">{attempt.state === 'done' ? `${attempt.acquired} sur ${attempt.total}` : attempt.state === 'grading' ? 'En correction' : 'À corriger'}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function PointCard({ point, onRemoved }: { point: Point; onRemoved: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const remove = () => api(`/points/${point.id}`, 'DELETE').then(onRemoved, (problem: Error) => setError(problem.message))
  return (
    <li className="card">
      <div className="answer-head">
        <h2>{point.title}</h2>
        <SpeakButton text={`${point.title}. ${point.expected}`} label={`Écouter : ${point.title}`} />
      </div>
      <p className="card-text">{point.expected}</p>
      <p className="card-foot">
        <span>{point.essential ? 'Essentiel' : 'Secondaire'}</span>
        {confirming
          ? <span><button onClick={() => setConfirming(false)}>Garder</button><button className="danger" onClick={remove}>Retirer</button></span>
          : <button onClick={() => setConfirming(true)}>Pas utile</button>}
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
    </li>
  )
}
