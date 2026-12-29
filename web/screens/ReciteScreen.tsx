import { Link, useNavigate, useParams } from 'react-router'
import type { SectionDetail } from '../../shared/types.ts'
import { useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { Recorder } from '../components/Recorder.tsx'
import { plural } from '../format.ts'
import { useRecitation } from '../useRecitation.ts'

export function ReciteScreen() {
  const { id = '', sectionId = '' } = useParams()
  const navigate = useNavigate()
  const { data, error, reload } = useData<SectionDetail>(`/sections/${sectionId}`)
  const recitation = useRecitation({ sectionId }, (attemptId) => void navigate(`/recitations/${attemptId}`, { replace: true }))
  const recording = recitation.stage.name === 'recording'

  return (
    <div className="screen screen-narrow recite">
      {!recording && <Link to={`/cours/${id}/partie/${sectionId}`} className="back"><Icon name="retour" size={20} />Retour</Link>}
      {error && <LoadError message={error.message} onRetry={reload} />}
      {data && (
        <>
          <div className="recite-head">
            <p>{data.courseName}</p>
            <h1 className="title">{data.section.title}</h1>
            {!recording && <p className="lead">Range ton cours et dis tout ce que tu as retenu, dans l’ordre que tu veux. Tu peux hésiter et te reprendre. J’attends {plural(data.points.length, 'point')}.</p>}
          </div>
          <Recorder recitation={recitation} label="Commencer à réciter" />
        </>
      )}
    </div>
  )
}
