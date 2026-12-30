import { useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import type { Course, CourseDoc, DocText } from '../../shared/types.ts'
import { api, useData } from '../api.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { useLeaveGuard } from '../components/LeaveGuard.tsx'
import { LoadError } from '../components/Notice.tsx'
import { plural } from '../format.ts'
import { useGoBack } from '../useGoBack.ts'

/** Le texte que l'IA a lu ou entendu, à corriger avec le vocal ou la photo sous les yeux. */
export function TextScreen() {
  const { id = '', docId = '' } = useParams()
  const course = useData<Course>(`/courses/${id}`)
  const text = useData<DocText>(`/docs/${docId}/text`)
  const doc = course.data?.docs.find((item) => item.id === docId)
  const error = course.error ?? text.error
  return (
    <div className="screen screen-narrow">
      {error && <LoadError message={error.message} onRetry={() => Promise.all([course.reload(), text.reload()])} />}
      {doc && text.fresh && text.data && <Editor doc={doc} saved={text.data} back={`/cours/${id}/document/${docId}`} />}
    </div>
  )
}

const split = (text: string) => text.split(/\n{2,}/)
const join = (blocks: string[]) => blocks.map((block) => block.trim()).filter(Boolean).join('\n\n')
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase()

function Editor({ doc, saved, back }: { doc: CourseDoc; saved: DocText; back: string }) {
  const navigate = useNavigate()
  const goBack = useGoBack(back)
  // Figé à l'ouverture : un rechargement ne doit pas écraser ce qu'elle est en train d'écrire.
  const [start] = useState(saved)
  const [blocks, setBlocks] = useState(() => split(start.text))
  const [first, setFirst] = useState(blocks)
  const [editing, setEditing] = useState<number | null>(start.text ? null : 0)
  const [search, setSearch] = useState('')
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const text = join(blocks)
  const dirty = text !== join(split(start.text))
  const { guard, release } = useLeaveGuard(dirty)
  const wanted = plain(search.trim())
  const shown = blocks.map((block, index) => ({ block, index })).filter(({ block, index }) => !wanted || index === editing || plain(block).includes(wanted))

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api(`/docs/${doc.id}/text`, 'PUT', { text })
      release()
      void navigate(back, { replace: true })
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }
  const putBack = () => {
    const original = split(start.original!)
    setBlocks(original)
    setFirst(original)
    setEditing(null)
    setAsking(false)
  }

  return (
    <>
      <button className="back" onClick={goBack}><Icon name="retour" size={20} />{doc.name}</button>
      <h1 className="title">{doc.kind === 'vocal' ? 'Ce que l’IA a entendu' : 'Ce que l’IA a lu'}</h1>
      <p className="lead">{start.text ? 'Touche un passage pour le corriger.' : 'L’IA n’a rien pu en tirer. Écris le texte toi-même.'} Quand tu enregistres, les points concernés sont mis à jour. Tes résultats et les points que tu as modifiés toi-même ne bougent pas.</p>
      <Source doc={doc} />
      {blocks.length > 5 && (
        <label className="field find"><span className="visually-hidden">Chercher un mot</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Chercher un mot" enterKeyHint="search" />
        </label>
      )}
      {wanted && <p className="hint" role="status">{shown.length ? plural(shown.length, 'passage') : 'Aucun passage avec ce mot. L’IA a pu l’écrire autrement.'}</p>}
      <div className="passages">
        {shown.map(({ block, index }) => index === editing
          ? <Passage key={index} value={block} onChange={(value) => setBlocks(blocks.map((item, at) => (at === index ? value : item)))} onDone={() => setEditing((now) => (now === index ? null : now))} />
          : <button key={index} className={block === first[index] ? 'passage' : 'passage is-changed'} onClick={() => setEditing(index)}>{block.trim() || 'Passage vide'}</button>)}
      </div>
      {start.original !== null && join(split(start.original)) !== text && <button className="button button-quiet" onClick={() => setAsking(true)}>Remettre le texte de l’IA</button>}
      <div className={dirty ? 'save-bar is-on' : 'save-bar'}>
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="button button-primary button-large" disabled={!dirty || busy} onClick={save}>Enregistrer le texte</button>
      </div>
      {asking && (
        <Dialog title="Remettre le texte de l’IA ?" action="Remettre" onConfirm={putBack} onClose={() => setAsking(false)}>
          <p>Toutes tes corrections de ce texte seront remplacées. Rien ne change tant que tu n’enregistres pas.</p>
        </Dialog>
      )}
      {guard}
    </>
  )
}

/** Même allure que le passage lu : au toucher, rien ne bouge sous le doigt. */
function Passage({ value, onChange, onDone }: { value: string; onChange: (value: string) => void; onDone: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = area.current!
    element.style.height = '0'
    element.style.height = `${Math.max(element.scrollHeight, 96)}px`
  }, [value])
  return <textarea ref={area} className="passage" aria-label="Corriger ce passage" value={value} autoFocus onChange={(event) => onChange(event.target.value)} onBlur={onDone} />
}

function Source({ doc }: { doc: CourseDoc }) {
  const [large, setLarge] = useState(false)
  const url = `/api/docs/${doc.id}`
  if (doc.kind === 'vocal') return <div className="source"><audio className="doc-audio" src={url} controls preload="metadata" /></div>
  if (doc.kind === 'photo')
    return (
      <div className="source">
        <button className="source-photo" onClick={() => setLarge(!large)} aria-label={large ? 'Réduire la photo' : 'Agrandir la photo'} aria-pressed={large}>
          <img className={large ? 'is-large' : undefined} src={url} alt={doc.name} />
        </button>
      </div>
    )
  return null
}
