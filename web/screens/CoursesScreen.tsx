import { useState } from 'react'
import { Link, useViewTransitionState } from 'react-router'
import type { Course, Semester, TrashItem } from '../../shared/types.ts'
import { useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { currentShelf, rememberShelf } from '../shelf.ts'
import { Volume } from '../components/Volume.tsx'
import { plural } from '../format.ts'

function VolumeLink({ course }: { course: Course }) {
  const to = `/cours/${course.id}`
  const opening = useViewTransitionState(to)
  return (
    <li>
      <Link to={to} className="volume-link" viewTransition style={opening ? { viewTransitionName: 'volume' } : undefined}>
        <Volume name={course.name} subject={course.subject} cover={course.cover} kinds={course.docs.map((doc) => doc.kind)} />
      </Link>
    </li>
  )
}

export function CoursesScreen() {
  const { data: courses, error, reload } = useData<Course[]>('/courses')
  const { data: trash } = useData<TrashItem[]>('/trash')
  const [shelf, setShelf] = useState(currentShelf)
  const shelves: (Semester | null)[] = courses?.some((course) => !course.semester) ? [1, 2, null] : [1, 2]
  const current = shelves.includes(shelf) ? shelf : 1
  const visible = courses?.filter((course) => course.semester === current)

  const choose = (value: Semester | null) => {
    rememberShelf(value)
    setShelf(value)
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <h1 className="title">Mes cours</h1>
        {!!courses?.length && (
          <Link to="/cours/nouveau" className="button button-primary button-small">
            <Icon name="plus" size={20} />Nouveau cours
          </Link>
        )}
      </header>
      {!!courses?.length && (
        <div className="segments shelf-tabs" role="group" aria-label="Semestre">
          {shelves.map((value) => (
            <button key={value} aria-pressed={current === value} onClick={() => choose(value)}>
              <span>{value ? `Semestre ${value}` : 'Autres'}</span>
            </button>
          ))}
        </div>
      )}
      {error && <LoadError message={error.message} onRetry={reload} />}
      {!courses && !error && <div className="shelf" aria-label="Chargement"><span className="ghost" /><span className="ghost" /></div>}
      {courses?.length === 0 && (
        <section className="empty">
          <Volume name="Ton premier cours" subject="6 crédits, fondamentale" cover="rouge" kinds={['pdf', 'vocal', 'photo']} />
          <h2>Crée un cours, puis dépose tout ce que tu as</h2>
          <p>PDF, photos de tes notes, vocaux de l’amphi. L’IA les lit et prépare ce que tu dois savoir redire.</p>
          <Link to="/cours/nouveau" className="button button-primary">Créer un cours</Link>
        </section>
      )}
      {!!courses?.length && !visible?.length && <p className="lead">Aucun cours dans ce semestre.</p>}
      {!!visible?.length && <ul className="shelf">{visible.map((course) => <VolumeLink key={course.id} course={course} />)}</ul>}
      {!!trash?.length && <Link to="/corbeille" className="button button-small button-plain shelf-trash"><Icon name="corbeille" size={20} />Corbeille, {plural(trash.length, 'élément')}</Link>}
    </div>
  )
}
