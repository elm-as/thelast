import type { Verdict } from '../shared/types.ts'

const DAY = 24 * 60 * 60 * 1000
/** Jours avant de revoir un point, selon le nombre de réussites d'affilée. */
const INTERVALS = [1, 2, 5, 12, 30]

export interface Memory {
  box: number
  dueAt: number | null
}

const startOfDay = (time: number) => time - (time % DAY)

/** Heure UTC, qui est aussi l'heure d'Abidjan : un point dû « demain » arrive à minuit chez elle. */
export function nextReview(memory: Memory, verdict: Verdict, now: number): { box: number; dueAt: number } {
  if (verdict !== 'acquis') return { box: 0, dueAt: startOfDay(now) + DAY }
  const wasDue = memory.dueAt === null || memory.dueAt <= now
  // Réussir deux fois le même jour ne prouve pas qu'on s'en souviendra : on n'avance pas.
  if (!wasDue) return { box: memory.box, dueAt: memory.dueAt! }
  const box = Math.min(memory.box + 1, INTERVALS.length - 1)
  return { box, dueAt: startOfDay(now) + INTERVALS[box]! * DAY }
}
