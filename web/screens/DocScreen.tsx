import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { TRASH_DAYS, type Course, type CourseDoc } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { isIOS, isStandalone } from '../device.ts'
import { KIND_LABEL, day, fileSize, plural } from '../format.ts'
import { moveToTrash } from '../trash.ts'

const EXTENSION = /\.[a-z0-9]{1,5}$/i

const isReading = (doc: CourseDoc) => doc.state === 'waiting' || doc.state === 'reading'

export function DocScreen() {
  const { id = '', docId = '' } = useParams()
  const navigate = useNavigate()
  const { data: course, error, reload } = useData<Course>(`/courses/${id}`, (value) => value.docs.some((item) => item.id === docId && isReading(item)))
  const [asking, setAsking] = useState<'delete' | 'rename' | null>(null)
  const [name, setName] = useState('')
  const doc = course?.docs.find((item) => item.id === docId)

  const remove = async () => {
    await moveToTrash('document', docId)
    void navigate(`/cours/${id}`, { replace: true })
  }
  const rename = async () => {
    await api(`/docs/${docId}`, 'PATCH', { name })
    await reload()
    setAsking(null)
  }

  return (
    <div className="screen screen-narrow">
      <Link to={`/cours/${id}`} className="back"><Icon name="retour" size={20} />{course?.name ?? 'Cours'}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {course && !doc && <p className="lead">Ce document n’existe plus. S’il a été supprimé, il est peut-être dans <Link to="/corbeille">la corbeille</Link>.</p>}
      {course && doc && (
        <>
          <div className="title-row">
            <h1 className="title title-doc">{doc.name}</h1>
            <button className="round" aria-label="Renommer le document" onClick={() => { setName(doc.name.replace(EXTENSION, '')); setAsking('rename') }}><Icon name="modifier" size={22} /></button>
          </div>
          <p className="lead">{KIND_LABEL[doc.kind]} · {fileSize(doc.size)} · ajouté le {day(doc.createdAt)}</p>
          <DocView key={doc.id} doc={doc} />
          <Reading doc={doc} count={course.sections.filter((section) => section.docId === doc.id).reduce((sum, section) => sum + section.marks.length, 0)} reload={reload} />
          <button className="button button-danger" onClick={() => setAsking('delete')}>Supprimer le document</button>
        </>
      )}
      {doc && asking === 'delete' && (
        <Dialog title="Supprimer ce document ?" action="Supprimer le document" onConfirm={remove} onClose={() => setAsking(null)}>
          <p>Ses parties à réciter et leurs résultats partent avec lui. Tu pourras le remettre depuis la corbeille pendant {TRASH_DAYS} jours.</p>
        </Dialog>
      )}
      {doc && asking === 'rename' && (
        <Dialog title="Renommer le document" action="Renommer" onConfirm={rename} onClose={() => setAsking(null)}>
          <label className="field"><span className="visually-hidden">Nom du document</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={150} enterKeyHint="done" autoFocus /></label>
        </Dialog>
      )}
    </div>
  )
}

/** Ce que l'IA a tiré du document, et de quoi retrouver un point effacé ou oublié. */
function Reading({ doc, count, reload }: { doc: CourseDoc; count: number; reload: () => Promise<void> }) {
  const [before, setBefore] = useState<number | null>(null)
  const [problem, setProblem] = useState('')

  const read = async () => {
    setProblem('')
    setBefore(null)
    try {
      await api(`/docs/${doc.id}/read`, 'POST')
      await reload()
      setBefore(count)
    } catch (failure) {
      setProblem((failure as Error).message)
    }
  }

  const found = before === null ? 0 : count - before
  return (
    <section className="group">
      <h2>Points à savoir</h2>
      <div className="sheet reading" role="status">
        {isReading(doc) ? (
          <>
            <p>{doc.state === 'waiting' ? 'En attente de lecture' : doc.progress < 0.6 ? 'Lecture en cours' : 'Recherche des points à savoir'}</p>
            <progress value={doc.progress} aria-label={`Lecture de ${doc.name}`} />
            <p className="hint">Tu peux quitter l’app, la lecture continue.</p>
          </>
        ) : (
          <>
            {doc.state === 'failed' ? <p className="field-error">{doc.error}</p>
              : before !== null && found > 0 ? <p>{plural(found, 'point ajouté', 'points ajoutés')} dans ce cours.</p>
              : before !== null ? <p>Rien de nouveau dans ce document. Si tu cherches quelque chose que tu as supprimé, regarde dans <Link to="/corbeille">la corbeille</Link>.</p>
              : doc.note ? <p>{doc.note}</p>
              : count ? <p>{plural(count, 'point tiré', 'points tirés')} de ce document.</p>
              : <p>Aucun point ne vient de ce document : il répète tes autres documents, ou tu as tout retiré.</p>}
            <button className="button button-quiet button-small" onClick={read}>{doc.state === 'failed' ? 'Relire le document' : 'Chercher des points manquants'}</button>
            <Link to="texte" className="button button-quiet button-small">{doc.state === 'failed' ? 'Écrire ou corriger le texte' : doc.kind === 'vocal' ? 'Corriger la transcription' : 'Corriger le texte lu'}</Link>
            {doc.state === 'ready' && before === null && <p className="hint">Chercher ajoute seulement ce qui manque. Si l’IA a mal {doc.kind === 'vocal' ? 'entendu' : 'lu'} un passage, corrige son texte. Tes résultats ne bougent pas.</p>}
          </>
        )}
        {problem && <p className="field-error" role="alert">{problem}</p>}
      </div>
    </section>
  )
}

function DocView({ doc }: { doc: CourseDoc }) {
  const url = `/api/docs/${doc.id}`
  const [broken, setBroken] = useState(false)
  if (doc.kind === 'photo' && !broken)
    return <img className="doc-photo" src={url} alt={doc.name} onError={() => setBroken(true)} />
  if (doc.kind === 'vocal' && !broken)
    return <audio className="doc-audio" src={url} controls preload="metadata" onError={() => setBroken(true)} />
  return <OpenDoc doc={doc} url={url} />
}

/** Dans l'app installée, iOS n'affiche que la première page d'un PDF : on passe par la feuille de partage. */
function OpenDoc({ doc, url }: { doc: CourseDoc; url: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')

  if (!(isIOS && isStandalone))
    return <a className="button button-primary" href={url} target="_blank" rel="noreferrer">Ouvrir le document</a>

  const prepare = async () => {
    setState('loading')
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      setFile(new File([blob], doc.name, { type: blob.type }))
      setState('idle')
    } catch {
      setState('failed')
    }
  }

  // iOS exige que le partage parte d'un geste : on télécharge d'abord, on ouvre au second toucher.
  return (
    <>
      {file
        ? <button className="button button-primary" onClick={() => void navigator.share({ files: [file] }).catch(() => {})}>Ouvrir avec…</button>
        : <button className="button button-primary" onClick={prepare} disabled={state === 'loading'}>{state === 'loading' ? 'Téléchargement…' : 'Télécharger le document'}</button>}
      {state === 'failed' && <p className="field-error" role="alert">Le téléchargement a échoué. Vérifie ton réseau et réessaie.</p>}
    </>
  )
}
