import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { Course, CourseDoc } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { LoadError, Notice } from '../components/Notice.tsx'
import { isIOS, isStandalone } from '../device.ts'
import { KIND_LABEL, day, fileSize } from '../format.ts'

export function DocScreen() {
  const { id = '', docId = '' } = useParams()
  const navigate = useNavigate()
  const { data: course, error, reload } = useData<Course>(`/courses/${id}`)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState('')
  const doc = course?.docs.find((item) => item.id === docId)

  const remove = async () => {
    try {
      await api(`/docs/${docId}`, 'DELETE')
      void navigate(`/cours/${id}`, { replace: true })
    } catch (failure) {
      setProblem((failure as Error).message)
    }
  }

  const readAgain = () =>
    api(`/docs/${docId}/read`, 'POST').then(() => navigate(`/cours/${id}`, { replace: true }), (failure: Error) => setProblem(failure.message))

  return (
    <div className="screen screen-narrow">
      <Link to={`/cours/${id}`} className="back"><Icon name="retour" size={20} />{course?.name ?? 'Cours'}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {course && !doc && <p className="lead">Ce document n’existe plus.</p>}
      {doc && (
        <>
          <h1 className="title title-doc">{doc.name}</h1>
          <p className="lead">{KIND_LABEL[doc.kind]} · {fileSize(doc.size)} · ajouté le {day(doc.createdAt)}</p>
          {doc.state === 'failed' && (
            <Notice action={<button className="button button-quiet button-small" onClick={readAgain}>Relire</button>}>{doc.error}</Notice>
          )}
          {doc.state === 'ready' && !course?.sections.some((section) => section.docId === doc.id) && (
            <Notice action={<button className="button button-quiet button-small" onClick={readAgain}>Relire</button>}>Ce document répète tes autres documents : il n’a pas ajouté de point. Relis-le si tu en as supprimé un depuis.</Notice>
          )}
          <DocView key={doc.id} doc={doc} />
          {problem && <p className="field-error" role="alert">{problem}</p>}
          {confirming ? (
            <div className="confirm">
              <p>Supprimer ce document ? Ses parties à réciter et leurs résultats partiront avec. On ne peut pas revenir en arrière.</p>
              <div className="dialog-actions">
                <button className="button button-quiet" onClick={() => setConfirming(false)}>Garder</button>
                <button className="button button-primary" onClick={remove}>Supprimer</button>
              </div>
            </div>
          ) : (
            <button className="button button-danger" onClick={() => setConfirming(true)}>Supprimer le document</button>
          )}
        </>
      )}
    </div>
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
