import type { Verdict } from '../shared/types.ts'

export const VERDICT_LABEL: Record<Verdict, string> = {
  acquis: 'Acquis', incomplet: 'Incomplet', faux: 'Inexact', oublie: 'Oublié', a_verifier: 'À vérifier',
}

/** Du plus urgent au moins urgent. */
export const TO_REWORK: Verdict[] = ['faux', 'oublie', 'incomplet', 'a_verifier']
