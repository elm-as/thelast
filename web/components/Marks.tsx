import type { Verdict } from '../../shared/types.ts'

/** Une case par point du cours, surlignée selon le dernier verdict. */
export function Marks({ marks }: { marks: (Verdict | null)[] }) {
  return (
    <span className="marks" aria-hidden="true">
      {marks.map((mark, index) => <span key={index} className={mark ? `mark verdict-${mark}` : 'mark'} />)}
    </span>
  )
}
