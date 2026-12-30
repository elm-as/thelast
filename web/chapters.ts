import { CHAPTERS_FROM, type Section } from '../shared/types.ts'

export interface Chapter {
  title: string
  /** Faux pour le groupe des parties qui n'ont pas encore de chapitre. */
  named: boolean
  parts: Section[]
}

export const hasChapters = (sections: Section[]) => sections.length >= CHAPTERS_FROM && sections.some((section) => section.chapter)

/** Dans l'ordre du cours, d'après la partie du milieu : en déplacer une seule ne fait pas remonter tout un chapitre. */
export function chaptersOf(sections: Section[]): Chapter[] {
  const place = new Map(sections.map((section, index) => [section.id, index]))
  const middle = ({ parts }: Chapter) => place.get(parts[Math.floor((parts.length - 1) / 2)]!.id)!
  return [...Map.groupBy(sections, (section) => section.chapter)]
    .map(([title, parts]) => ({ title: title ?? 'Autres parties', named: title !== null, parts }))
    .sort((a, b) => middle(a) - middle(b))
}
