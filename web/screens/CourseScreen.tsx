import { useRef } from 'react'
import { Link, useParams, useViewTransitionState } from 'react-router'
import type { Course, CourseDoc, Verdict } from '../../shared/types.ts'
import { useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { Marks } from '../components/Marks.tsx'
import { LoadError } from '../components/Notice.tsx'
import { KIND_LABEL, day, fileSize, plural } from '../format.ts'
import { addFiles, dismissUpload, retryUpload, useUploads } from '../uploads.ts'

const ACCEPT = '.pdf,.docx,.pptx,image/*,audio/*,.m4a,.mp3,.wav,.ogg,.opus'

const isReading = (doc: CourseDoc) => doc.state === 'waiting' || doc.state === 'reading'

function progressLabel(marks: (Verdict | null)[]) {
  if (!marks.some(Boolean)) return `${plural(marks.length, 'point')}, jamais récité`
  return `${marks.filter((mark) => mark === 'acquis').length} sur ${plural(marks.length, 'point')} acquis`
}

export function CourseScreen() {
  const { id = '' } = useParams()
  const { data: course, error, reload } = useData<Course>(`/courses/${id}`, (value) => value.docs.some(isReading))
  const uploads = useUploads(id)
  const picker = useRef<HTMLInputElement>(null)
  const closing = useViewTransitionState('/')
  const opening = useViewTransitionState(`/cours/${id}`)

  if (!course)
    return (
      <div className="screen">
        <Link to="/" className="back" viewTransition><Icon name="retour" size={20} />Mes cours</Link>
        {error && <LoadError message={error.message} onRetry={reload} />}
      </div>
    )

  const empty = !course.docs.length && !uploads.length
  return (
    <div className="course">
      <header className={`course-head cover-${course.cover}`} style={closing || opening ? { viewTransitionName: 'volume' } : undefined}>
        <div className="course-bar">
          <Link to="/" className="round" aria-label="Retour à mes cours" viewTransition><Icon name="retour" /></Link>
          <Link to={`/cours/${id}/modifier`} className="round" aria-label="Modifier le cours"><Icon name="modifier" size={22} /></Link>
        </div>
        <h1>{course.name}</h1>
        <p>{[course.subject, course.docs.length ? plural(course.docs.length, 'document') : ''].filter(Boolean).join(' · ') || 'Aucun document'}</p>
      </header>

      <div className="course-body">
        {error && <LoadError message={error.message} onRetry={reload} />}
        <input ref={picker} type="file" multiple accept={ACCEPT} hidden aria-label="Choisir des documents"
          onChange={(event) => {
            addFiles(id, [...(event.target.files ?? [])], reload)
            event.target.value = ''
          }} />
        {empty ? (
          <section className="drop">
            <h2>Dépose ton cours</h2>
            <p>PDF, Word, PowerPoint, photos de tes notes, vocaux. Tu peux en choisir plusieurs d’un coup.</p>
            <button className="button button-primary" onClick={() => picker.current?.click()}>Ajouter des documents</button>
            <p className="hint">Pour un mémo vocal : dans Dictaphone, partage-le, puis choisis « Enregistrer dans Fichiers ».</p>
          </section>
        ) : (
          <>
            {!!course.sections.length && (
              <section className="group">
                <h2>À réciter</h2>
                <ul className="docs">
                  {course.sections.map((section) => (
                    <li key={section.id}>
                      <Link to={`/cours/${id}/partie/${section.id}`} className="doc part">
                        <span className="doc-text">
                          <span className="part-name">{section.title}</span>
                          <Marks marks={section.marks} />
                          <span className="doc-meta">{progressLabel(section.marks)}</span>
                        </span>
                        <Icon name="suite" size={18} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="group">
            <h2>Documents</h2>
            <ul className="docs">
              {course.docs.map((doc) => (
                <li key={doc.id}>
                  <Link to={`/cours/${id}/document/${doc.id}`} className="doc">
                    <span className={`onglet kind-${doc.kind}`} aria-hidden="true" />
                    <span className="doc-text">
                      <span className="doc-name">{doc.name}</span>
                      {isReading(doc)
                        ? <><progress value={doc.progress} aria-label={`Lecture de ${doc.name}`} /><span className="doc-meta">{doc.state === 'waiting' ? 'En attente de lecture' : doc.progress < 0.6 ? 'Lecture en cours' : 'Recherche des points à savoir'}</span></>
                        : doc.state === 'failed' ? <span className="field-error">{doc.error}</span>
                        : <span className="doc-meta">{KIND_LABEL[doc.kind]} · {fileSize(doc.size)} · {day(doc.createdAt)}</span>}
                    </span>
                    <Icon name="suite" size={18} />
                  </Link>
                </li>
              ))}
              {uploads.map((upload) => (
                <li key={upload.id} className="doc doc-upload">
                  <span className="doc-text">
                    <span className="doc-name">{upload.name}</span>
                    {upload.error
                      ? <span className="field-error" role="alert">{upload.error}</span>
                      : <progress value={upload.progress} aria-label={`Envoi de ${upload.name}`} />}
                  </span>
                  {upload.canRetry && upload.error && <button className="button button-quiet button-small" onClick={() => retryUpload(upload.id)}>Réessayer</button>}
                  {upload.error && (
                    <button className="round" onClick={() => dismissUpload(upload.id)} aria-label={`Retirer ${upload.name} de la liste`}>
                      <Icon name="non" size={20} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {course.docs.some(isReading) && <p className="hint">Tu peux quitter l’app, la lecture continue.</p>}
            </section>
            <button className={course.sections.length ? 'button button-quiet' : 'button button-primary'} onClick={() => picker.current?.click()}><Icon name="plus" size={20} />Ajouter des documents</button>
          </>
        )}
      </div>
    </div>
  )
}
