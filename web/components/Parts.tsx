import { useState } from 'react'
import { Link } from 'react-router'
import { CHAPTERS_FROM, type Section, type Verdict } from '../../shared/types.ts'
import { plural } from '../format.ts'
import { Icon } from './Icon.tsx'
import { Marks } from './Marks.tsx'

const acquired = (marks: (Verdict | null)[]) => marks.filter((mark) => mark === 'acquis').length

function progressLabel(marks: (Verdict | null)[]) {
  if (!marks.some(Boolean)) return `${plural(marks.length, 'point')}, jamais récité`
  return `${acquired(marks)} sur ${plural(marks.length, 'point')} acquis`
}

// Retenu hors de l'écran : en revenant d'une partie, elle retrouve ses chapitres comme elle les a laissés.
const opened = new Map<string, Set<string>>()

/** Les parties à réciter : une simple liste, ou des chapitres à ouvrir quand il y en a beaucoup. */
export function Parts({ courseId, sections }: { courseId: string; sections: Section[] }) {
  const chapters = [...Map.groupBy(sections, (section) => section.chapter ?? 'Autres parties')]
  const [open, setOpen] = useState<Set<string> | null>(() => opened.get(courseId) ?? null)
  if (sections.length < CHAPTERS_FROM || !sections.some((section) => section.chapter)) return <List courseId={courseId} sections={sections} />

  // Au départ, seul le chapitre où elle en est s'ouvre.
  const current = chapters.find(([, parts]) => parts.some((part) => !part.marks.some(Boolean))) ?? chapters[0]!
  const shown = open ?? new Set([current[0]])
  const toggle = (title: string) => {
    const next = new Set(shown)
    if (!next.delete(title)) next.add(title)
    opened.set(courseId, next)
    setOpen(next)
  }
  return (
    <div className="chapters">
      {chapters.map(([title, parts]) => {
        const marks = parts.flatMap((part) => part.marks)
        return (
          <section key={title} className="chapter">
            <h3>
              <button aria-expanded={shown.has(title)} onClick={() => toggle(title)}>
                <span className="doc-text">
                  <span className="chapter-name">{title}</span>
                  <span className="gauge" aria-hidden="true"><span style={{ width: `${(100 * acquired(marks)) / marks.length}%` }} /></span>
                  <span className="doc-meta">{plural(parts.length, 'partie')}, {progressLabel(marks)}</span>
                </span>
                <Icon name="suite" size={18} />
              </button>
            </h3>
            {shown.has(title) && <List courseId={courseId} sections={parts} />}
          </section>
        )
      })}
    </div>
  )
}

const List = ({ courseId, sections }: { courseId: string; sections: Section[] }) => (
  <ul className="docs">
    {sections.map((section) => (
      <li key={section.id}>
        <Link to={`/cours/${courseId}/partie/${section.id}`} className="doc part">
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
)
