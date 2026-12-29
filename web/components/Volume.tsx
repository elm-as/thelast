import type { CSSProperties } from 'react'
import type { Cover, DocKind } from '../../shared/types.ts'
import { plural } from '../format.ts'

const MAX_TABS = 5

interface Props {
  name: string
  subject: string
  cover: Cover
  kinds: DocKind[]
}

/** Un cours est un volume du Code : il s'épaissit à chaque document, et chacun y laisse un onglet. */
export function Volume({ name, subject, cover, kinds }: Props) {
  return (
    <span className={`volume cover-${cover}`} style={{ '--docs': Math.min(kinds.length, MAX_TABS) } as CSSProperties}>
      <span className="volume-tabs" aria-hidden="true">
        {kinds.slice(-MAX_TABS).map((kind, index) => <span key={index} className={`onglet kind-${kind}`} />)}
      </span>
      <span className="volume-pages" aria-hidden="true" />
      <span className="volume-cover">
        <span className="volume-name">{name}</span>
        <span className="volume-meta">
          <span>{subject}</span>
          <span>{kinds.length ? plural(kinds.length, 'document') : 'Vide'}</span>
        </span>
      </span>
    </span>
  )
}
