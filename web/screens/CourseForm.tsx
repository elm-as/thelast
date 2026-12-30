import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { programmeCourses } from '../../shared/programme.ts'
import { COVERS, TRASH_DAYS, type Course, type Cover, type Semester, type TrashItem } from '../../shared/types.ts'
import { api, remember, useData } from '../api.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { currentShelf, rememberShelf } from '../shelf.ts'
import { LoadError } from '../components/Notice.tsx'
import { Volume } from '../components/Volume.tsx'
import { plural } from '../format.ts'
import { moveToTrash } from '../trash.ts'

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
      {!course && <Programme onPick={(unit) => { setName(unit.name); setSubject(unit.subject); setCover(unit.cover); setSemester(unit.semester); setError('') }} />}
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
  const [asking, setAsking] = useState(false)
  const remove = async () => {
    await moveToTrash('cours', course.id)
    void navigate('/', { replace: true })
  }
  return (
    <>
      <button className="button button-danger" onClick={() => setAsking(true)}>Supprimer le cours</button>
      {asking && (
        <Dialog title={`Supprimer « ${course.name} » ?`} action="Supprimer le cours" onConfirm={remove} onClose={() => setAsking(false)}>
          <p>{course.docs.length ? `${plural(course.docs.length, 'document')} et tes résultats partent avec lui. ` : ''}Tu pourras le remettre depuis la corbeille pendant {TRASH_DAYS} jours.</p>
        </Dialog>
      )}
    </>
  )
}

/** Une matière de l'année effacée par erreur se remet en un geste, avec ses crédits et sa couleur. */
function Programme({ onPick }: { onPick: (course: ReturnType<typeof programmeCourses>[number]) => void }) {
  const { data: courses } = useData<Course[]>('/courses')
  const { data: trash } = useData<TrashItem[]>('/trash')
  if (!courses || !trash) return null
  const taken = new Set([...courses.map((course) => course.name), ...trash.filter((item) => item.type === 'cours').map((item) => item.title)])
  const missing = programmeCourses().filter((course) => !taken.has(course.name))
  const binned = trash.filter((item) => item.type === 'cours').length
  if (!missing.length && !binned) return null
  return (
    <section className="group">
      {!!binned && <p className="tip">{plural(binned, 'cours supprimé', 'cours supprimés')} dans <Link to="/corbeille">la corbeille</Link>, avec {binned > 1 ? 'leurs' : 'ses'} documents.</p>}
      {!!missing.length && (
        <>
          <h2>Remettre une matière de l’année</h2>
          <div className="chips">
            {missing.map((course) => <button key={course.name} type="button" className={`chip cover-${course.cover}`} onClick={() => onPick(course)}><span className="dot" />{course.name}</button>)}
          </div>
        </>
      )}
    </section>
  )
}
