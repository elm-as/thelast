import { useState } from 'react'
import { Link } from 'react-router'
import type { Review, ReviewPoint } from '../../shared/types.ts'
import { useData } from '../api.ts'
import { Drill } from '../components/Drill.tsx'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { day, plural } from '../format.ts'

export function ReviewScreen() {
  const { data, error, reload } = useData<Review>('/review')
  // On fige la liste au départ : chaque réponse fait bouger les échéances.
  const [session, setSession] = useState<ReviewPoint[] | null>(null)

  if (session)
    return (
      <div className="screen screen-narrow">
        <button className="back" onClick={() => { setSession(null); void reload() }}><Icon name="retour" size={20} />Réviser</button>
        <Drill points={session} backTo="/" backLabel="Revenir à mes cours" />
      </div>
    )

  const courses = data ? [...Map.groupBy(data.points, (point) => point.courseName)] : []
  return (
    <div className="screen screen-narrow">
      <h1 className="title">Réviser</h1>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {data && data.total > 0 && (
        <div className="stack">
          <p className="lead">{plural(data.total, 'point')} à revoir aujourd’hui{data.total > data.points.length && `. On commence par les ${data.points.length} plus importants`}.</p>
          <ul className="sheet rows">
            {courses.map(([name, points]) => (
              <li key={name} className="row"><span className={`dot cover-${points[0]!.cover}`} /><span className="row-main">{name}</span><span className="row-value">{plural(points.length, 'point')}</span></li>
            ))}
          </ul>
          <button className="button button-primary button-large" onClick={() => setSession(data.points)}>Commencer</button>
          <p className="hint">Une question à la fois, tu réponds à voix haute.</p>
        </div>
      )}
      {data?.total === 0 && (
        <div className="stack">
          <p className="lead">{data.nextAt
            ? `Rien à revoir aujourd’hui. La suite arrive le ${day(data.nextAt)}.`
            : 'Récite une première partie d’un cours. Ce que tu auras oublié reviendra ici le lendemain, et ce que tu sais, de plus en plus rarement.'}</p>
          <Link to="/" className="button button-primary">Choisir un cours</Link>
        </div>
      )}
    </div>
  )
}
