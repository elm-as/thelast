import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import type { Point, PointText, SectionDetail } from '../../shared/types.ts'
import { api, refreshAll, useData } from '../api.ts'
import { useLeaveGuard } from '../components/LeaveGuard.tsx'
import { LoadError } from '../components/Notice.tsx'
import { say } from '../trash.ts'
import { useGoBack } from '../useGoBack.ts'

export function PointScreen() {
  const { id = '', sectionId = '', pointId = '' } = useParams()
  const { data, error, fresh, reload } = useData<SectionDetail>(`/sections/${sectionId}`)
  const point = data?.points.find((item) => item.id === pointId)
  return (
    <div className="screen screen-narrow">
      {error && <LoadError message={error.message} onRetry={reload} />}
      {point && fresh && <Fields key={point.id} point={point} docPath={`/cours/${id}/document/${data!.section.docId}`} back={`/cours/${id}/partie/${sectionId}`} />}
      {data && !point && <p className="lead">Ce point n’existe plus. S’il a été supprimé, il est peut-être dans <Link to="/corbeille">la corbeille</Link>.</p>}
    </div>
  )
}

const textOf = ({ title, question, expected, hint, essential }: Point): PointText => ({ title, question, expected, hint, essential })

function Fields({ point, docPath, back }: { point: Point; docPath: string; back: string }) {
  const goBack = useGoBack(back)
  // La version de départ : elle sert à savoir s'il y a un changement, et à l'annuler.
  const [before] = useState(() => textOf(point))
  const [values, setValues] = useState(before)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dirty = (Object.keys(before) as (keyof PointText)[]).some((key) => values[key] !== before[key])
  const { guard, release } = useLeaveGuard(dirty)
  const change = (part: Partial<PointText>) => {
    setValues({ ...values, ...part })
    setError('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      if (dirty) {
        await api(`/points/${point.id}`, 'PUT', values)
        say('Point modifié', async () => {
          await api(`/points/${point.id}`, 'PUT', before)
          await refreshAll()
          say('Point remis comme avant')
        })
      }
      release()
      goBack()
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }

  return (
    <>
      <button className="back" onClick={goBack}>Annuler</button>
      <h1 className="title">Modifier ce point</h1>
      <p className="lead">Tes récitations seront comparées à ce que tu écris ici. Pour vérifier, <Link to={docPath}>ouvre le document d’origine</Link>.</p>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Titre</span>
          <input value={values.title} onChange={(event) => change({ title: event.target.value })} maxLength={160} required enterKeyHint="next" />
        </label>
        <label className="field">
          <span>Question posée</span>
          <textarea value={values.question} onChange={(event) => change({ question: event.target.value })} maxLength={400} required rows={3} />
        </label>
        <label className="field">
          <span>Ce qu’il faut dire</span>
          <textarea className="field-read" value={values.expected} onChange={(event) => change({ expected: event.target.value })} maxLength={1500} required rows={6} />
        </label>
        <label className="field">
          <span>Indice <em>facultatif</em></span>
          <textarea value={values.hint} onChange={(event) => change({ hint: event.target.value })} maxLength={400} rows={2} />
        </label>
        <fieldset>
          <legend>Importance</legend>
          <div className="segments">
            {[true, false].map((value) => (
              <label key={String(value)}>
                <input type="radio" name="essential" checked={values.essential === value} onChange={() => change({ essential: value })} />
                <span>{value ? 'Essentiel' : 'Secondaire'}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy}>Enregistrer</button>
      </form>
      {guard}
    </>
  )
}
