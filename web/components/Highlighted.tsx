import type { CSSProperties } from 'react'
import type { Segment } from '../../shared/match.ts'

/** Surligne les passages reconnus, dans l'ordre de lecture. */
export function Highlighted({ segments }: { segments: Segment[] }) {
  let read = 0
  return segments.map((segment, index) => {
    const delay = read * 16
    read += segment.text.length
    if (!segment.found) return <span key={index}>{segment.text}</span>
    const style = { '--delay': `${delay}ms`, '--duration': `${Math.max(180, segment.text.length * 16)}ms` } as CSSProperties
    return <mark key={index} className="stroke" style={style}>{segment.text}</mark>
  })
}
