import { useState } from 'react'
import { Link, useParams } from 'react-router'
import type { Course, Section } from '../../shared/types.ts'
import { api, refreshAll, useData } from '../api.ts'
import { chaptersOf, hasChapters, type Chapter } from '../chapters.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { plural } from '../format.ts'
import { say } from '../trash.ts'

/** Pour remettre à sa façon le rangement proposé par l'IA. */
export function ChaptersScreen() {
  const { id = '' } = useParams()
  const { data: course, error, reload } = useData<Course>(`/courses/${id}`)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [renaming, setRenaming] = useState<Chapter | null>(null)
  const [moving, setMoving] = useState(false)

  const chapters = course ? chaptersOf(course.sections) : []
  // Une partie supprimée entre-temps ne doit pas rester choisie.
  const chosen = course?.sections.filter((section) => picked.has(section.id)) ?? []

  const place = async (parts: Section[], name: string, done: string) => {
    const save = (values: [string, string | null][]) => api(`/courses/${id}/chapters`, 'PUT', { chapters: Object.fromEntries(values) })
    await save(parts.map((part) => [part.id, name]))
    await refreshAll()
    say(done, async () => {
      await save(parts.map((part) => [part.id, part.chapter]))
      await refreshAll()
      say('Remis comme avant')
    })
  }
  const pick = (part: Section) => {
    const next = new Set(picked)
    if (!next.delete(part.id)) next.add(part.id)
    setPicked(next)
  }

  return (
    <div className="screen screen-narrow">
      <Link to={`/cours/${id}`} className="back"><Icon name="retour" size={20} />{course?.name ?? 'Cours'}</Link>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {course && (
        <>
          <h1 className="title">Modifier les chapitres</h1>
          <p className="lead">{hasChapters(course.sections)
            ? 'Touche le crayon pour renommer un chapitre. Coche des parties pour les déplacer. Tes résultats ne bougent pas.'
            : 'Ce cours a trop peu de parties pour être rangé par chapitres.'}</p>
          {hasChapters(course.sections) && (
            <div className="chapters">
              {chapters.map((chapter) => (
                <section key={chapter.title} className="chapter">
                  <div className="chapter-edit">
                    <h2 className="chapter-name">{chapter.title}</h2>
                    <button className="round" aria-label={`Renommer : ${chapter.title}`} onClick={() => setRenaming(chapter)}><Icon name="modifier" size={22} /></button>
                  </div>
                  <ul>
                    {chapter.parts.map((part) => (
                      <li key={part.id}>
                        <label className="pick"><input type="checkbox" checked={picked.has(part.id)} onChange={() => pick(part)} /><span><mark>{part.title}</mark></span></label>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {!!chosen.length && (
            <div className="save-bar is-on pair">
              <button className="button button-quiet" onClick={() => setPicked(new Set())}>Décocher</button>
              <button className="button button-primary" onClick={() => setMoving(true)}>Déplacer {plural(chosen.length, 'partie')}</button>
            </div>
          )}
        </>
      )}
      {renaming && (
        <Rename chapter={renaming} others={chapters.filter((chapter) => chapter.named && chapter.title !== renaming.title)} onClose={() => setRenaming(null)}
          onSave={async (name, joined) => {
            if (name !== renaming.title) await place(renaming.parts, name, joined ? 'Chapitres réunis' : 'Chapitre renommé')
            setRenaming(null)
          }} />
      )}
      {moving && (
        <Move count={chosen.length} chapters={chapters.filter((chapter) => chapter.named)} onClose={() => setMoving(false)}
          onSave={async (name) => {
            await place(chosen, name, chosen.length > 1 ? `${chosen.length} parties déplacées` : 'Partie déplacée')
            setPicked(new Set())
            setMoving(false)
          }} />
      )}
    </div>
  )
}

/** Le même nom, aux majuscules près, désigne le même chapitre. */
const match = (chapters: Chapter[], name: string) => chapters.find(({ title }) => title.toLowerCase() === name.trim().toLowerCase())

function required(name: string) {
  if (!name.trim()) throw new Error('Donne un nom au chapitre.')
  return name.trim()
}

function Rename({ chapter, others, onSave, onClose }: { chapter: Chapter; others: Chapter[]; onSave: (name: string, joined: boolean) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(chapter.named ? chapter.title : '')
  const twin = match(others, name)
  return (
    <Dialog title="Renommer le chapitre" action={twin ? 'Réunir' : 'Renommer'} onConfirm={async () => onSave(twin?.title ?? required(name), !!twin)} onClose={onClose}>
      <label className="field"><span className="visually-hidden">Nom du chapitre</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} enterKeyHint="done" autoFocus /></label>
      {twin && <p className="dialog-note" role="status">Ce chapitre existe déjà. Les parties des deux seront réunies.</p>}
    </Dialog>
  )
}

function Move({ count, chapters, onSave, onClose }: { count: number; chapters: Chapter[]; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [target, setTarget] = useState<string | null>(null)
  const [fresh, setFresh] = useState(false)
  const [name, setName] = useState('')
  const confirm = async () => {
    if (!fresh && target === null) throw new Error('Choisis un chapitre.')
    await onSave(fresh ? match(chapters, name)?.title ?? required(name) : target!)
  }
  return (
    <Dialog title={`Déplacer ${plural(count, 'partie')} vers`} action="Déplacer" onConfirm={confirm} onClose={onClose}>
      <div className="targets">
        {chapters.map(({ title }) => (
          <label key={title} className="pick"><input type="radio" name="target" checked={!fresh && target === title} onChange={() => { setTarget(title); setFresh(false) }} /><span><mark>{title}</mark></span></label>
        ))}
        <label className="pick"><input type="radio" name="target" checked={fresh} onChange={() => setFresh(true)} /><span><mark>Nouveau chapitre</mark></span></label>
      </div>
      {fresh && <label className="field"><span className="visually-hidden">Nom du nouveau chapitre</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="Nom du chapitre" enterKeyHint="done" autoFocus /></label>}
    </Dialog>
  )
}
