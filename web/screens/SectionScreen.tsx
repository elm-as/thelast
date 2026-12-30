import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { TRASH_DAYS, type Point, type SectionDetail, type TrashRef } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { Marks } from '../components/Marks.tsx'
import { LoadError } from '../components/Notice.tsx'
import { SpeakButton } from '../components/SpeakButton.tsx'
import { dayAndTime, plural } from '../format.ts'
import { moveToTrash, say } from '../trash.ts'

export function SectionScreen() {
  const { id = '', sectionId = '' } = useParams()
  const { data, error, reload } = useData<SectionDetail>(`/sections/${sectionId}`)
  const navigate = useNavigate()
  const [reading, setReading] = useState(false)
  const [asking, setAsking] = useState<'delete' | 'rename' | null>(null)
  const [name, setName] = useState('')

  const leaveIfGone = (gone: TrashRef) => gone.type === 'partie' ? void navigate(`/cours/${id}`, { replace: true }) : void reload()
  const remove = async () => leaveIfGone(await moveToTrash('partie', sectionId))

  const rename = async () => {
    await api(`/sections/${sectionId}`, 'PATCH', { title: name })
    await reload()
    setAsking(null)
  }

  return (
    <div className="screen screen-narrow">
      <Link to={`/cours/${id}`} className="back"><Icon name="retour" size={20} />{data?.courseName ?? 'Cours'}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {data && (
        <div className="stack">
          <div className="title-row">
            <h1 className="title">{data.section.title}</h1>
            <button className="round" aria-label="Renommer la partie" onClick={() => { setName(data.section.title); setAsking('rename') }}><Icon name="modifier" size={22} /></button>
          </div>
          <Marks marks={data.section.marks} />
          <p className="lead">{plural(data.points.length, 'point')} à savoir redire{data.section.marks.some(Boolean) && `, ${data.section.marks.filter((mark) => mark === 'acquis').length} acquis`}.</p>
          <Link to="reciter" className="button button-primary button-large"><Icon name="micro" />Réciter cette partie</Link>
          <button className="button button-quiet" aria-expanded={reading} onClick={() => setReading(!reading)}>{reading ? 'Cacher la fiche' : 'Relire la fiche'}</button>
          {reading && <ul className="sheet cards">{data.points.map((point) => <PointCard key={point.id} point={point} onRemoved={leaveIfGone} />)}</ul>}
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
          <button className="button button-danger" onClick={() => setAsking('delete')}>Supprimer la partie</button>
          {asking === 'rename' && (
            <Dialog title="Renommer la partie" action="Renommer" onConfirm={rename} onClose={() => setAsking(null)}>
              <label className="field"><span className="visually-hidden">Nom de la partie</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={160} enterKeyHint="done" autoFocus /></label>
            </Dialog>
          )}
          {asking === 'delete' && (
            <Dialog title="Supprimer cette partie ?" action="Supprimer la partie" onConfirm={remove} onClose={() => setAsking(null)}>
              <p>{plural(data.points.length, 'point')} et tes résultats partent avec elle. Tu pourras la remettre depuis la corbeille pendant {TRASH_DAYS} jours.</p>
            </Dialog>
          )}
        </div>
      )}
    </div>
  )
}

function PointCard({ point, onRemoved }: { point: Point; onRemoved: (gone: TrashRef) => void }) {
  const [busy, setBusy] = useState(false)
  // Pas de question ici : c'est un petit geste, et « Annuler » s'affiche aussitôt.
  const remove = () => {
    setBusy(true)
    moveToTrash('point', point.id).then(onRemoved, (problem: Error) => {
      say(problem.message)
      setBusy(false)
    })
  }
  return (
    <li className="card">
      <div className="answer-head">
        <h2>{point.title}</h2>
        <SpeakButton text={`${point.title}. ${point.expected}`} label={`Écouter : ${point.title}`} />
      </div>
      <p className="card-text">{point.expected}</p>
      <p className="card-foot">
        <span>{point.essential ? 'Essentiel' : 'Secondaire'}</span>
        <Link to={`point/${point.id}`} aria-label={`Modifier : ${point.title}`}>Modifier</Link>
        <button onClick={remove} disabled={busy} aria-label={`Pas utile : ${point.title}`}>Pas utile</button>
      </p>
    </li>
  )
}
