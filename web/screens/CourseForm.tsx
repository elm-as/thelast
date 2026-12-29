import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { COVERS, type Course, type Cover, type Semester } from '../../shared/types.ts'
import { api, remember, useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { currentShelf, rememberShelf } from '../shelf.ts'
import { LoadError } from '../components/Notice.tsx'
import { Volume } from '../components/Volume.tsx'
import { plural } from '../format.ts'

const COVER_NAMES: Record<Cover, string> = {
  rouge: 'Rouge', marine: 'Bleu marine', sapin: 'Vert sapin', prune: 'Prune', ardoise: 'Ardoise', ocre: 'Ocre',
}

export function CourseForm() {
  const { id } = useParams()
  return id ? <EditCourse id={id} /> : <Fields />
}

function EditCourse({ id }: { id: string }) {
  const { data, error, reload } = useData<Course>(`/courses/${id}`)
  if (data) return <Fields course={data} />
  return <div className="screen screen-narrow">{error && <LoadError message={error.message} onRetry={reload} />}</div>
}

function Fields({ course }: { course?: Course }) {
  const navigate = useNavigate()
  const [name, setName] = useState(course?.name ?? '')
  const [subject, setSubject] = useState(course?.subject ?? '')
  const [cover, setCover] = useState<Cover>(course?.cover ?? 'rouge')
  const [semester, setSemester] = useState<Semester | null>(course ? course.semester : currentShelf())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const back = course ? `/cours/${course.id}` : '/'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Donne un nom au cours.')
    setBusy(true)
    try {
      const values = { name, subject, cover, semester }
      const saved = course
        ? await api<Course>(`/courses/${course.id}`, 'PUT', values)
        : await api<Course>('/courses', 'POST', values)
      rememberShelf(saved.semester)
      remember(`/courses/${saved.id}`, saved)
      void navigate(`/cours/${saved.id}`, { replace: true })
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="screen screen-narrow">
      <Link to={back} className="back"><Icon name="retour" size={20} />{course ? course.name : 'Mes cours'}</Link>
      <h1 className="title">{course ? 'Modifier le cours' : 'Nouveau cours'}</h1>
      <div className="form-preview" aria-hidden="true">
        <Volume name={name || 'Nom du cours'} subject={subject || 'Précision'} cover={cover} kinds={course?.docs.map((doc) => doc.kind) ?? []} />
      </div>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Nom du cours</span>
          <input value={name} onChange={(event) => { setName(event.target.value); setError('') }} maxLength={120}
            placeholder="Droit des personnes" enterKeyHint="next" aria-invalid={!!error} />
        </label>
        <label className="field">
          <span>Précision <em>facultatif</em></span>
          <input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={80} placeholder="TD du mardi" enterKeyHint="done" />
        </label>
        <fieldset>
          <legend>Semestre</legend>
          <div className="segments">
          {([1, 2, null] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="semester" checked={semester === value} onChange={() => setSemester(value)} />
              <span>{value === 1 ? 'Premier' : value === 2 ? 'Second' : 'Aucun'}</span>
            </label>
          ))}
          </div>
        </fieldset>
        <fieldset className="swatches">
          <legend>Couverture</legend>
          {COVERS.map((value) => (
            <label key={value} className={`swatch cover-${value}`}>
              <input type="radio" name="cover" checked={cover === value} onChange={() => setCover(value)} />
              <span className="visually-hidden">{COVER_NAMES[value]}</span>
              <Icon name="ok" size={22} />
            </label>
          ))}
        </fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy}>{course ? 'Enregistrer' : 'Créer le cours'}</button>
      </form>
      {course && <DeleteCourse course={course} />}
    </div>
  )
}

function DeleteCourse({ course }: { course: Course }) {
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')

  const remove = async () => {
    try {
      await api(`/courses/${course.id}`, 'DELETE')
      dialog.current?.close()
      void navigate('/', { replace: true })
    } catch (problem) {
      setError((problem as Error).message)
    }
  }

  // Si l'écran se ferme pendant que la fenêtre est ouverte, on ne laisse pas la page bloquée derrière.
  useEffect(() => () => dialog.current?.close(), [])

  return (
    <>
      <button className="button button-danger" onClick={() => dialog.current?.showModal()}>Supprimer le cours</button>
      <dialog ref={dialog} className="dialog" aria-labelledby="delete-title">
        <h2 id="delete-title">Supprimer « {course.name} » ?</h2>
        <p>{course.docs.length ? `${plural(course.docs.length, 'document')} à l’intérieur ${course.docs.length > 1 ? 'seront supprimés' : 'sera supprimé'} aussi. ` : ''}On ne peut pas revenir en arrière.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-quiet" onClick={() => dialog.current?.close()}>Garder le cours</button>
          <button className="button button-primary" onClick={remove}>Supprimer le cours</button>
        </div>
      </dialog>
    </>
  )
}
