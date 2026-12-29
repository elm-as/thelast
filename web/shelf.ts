import type { Semester } from '../shared/types.ts'

const KEY = 'semestre'

/** Le semestre affiché en dernier : l'app rouvre au même endroit. */
export function currentShelf(): Semester | null {
  const value = localStorage.getItem(KEY)
  return value === '2' ? 2 : value === 'autres' ? null : 1
}

export const rememberShelf = (semester: Semester | null) => localStorage.setItem(KEY, semester ? String(semester) : 'autres')
