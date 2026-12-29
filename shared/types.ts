export const COVERS = ['rouge', 'marine', 'sapin', 'prune', 'ardoise', 'ocre'] as const
export type Cover = (typeof COVERS)[number]

export type DocKind = 'pdf' | 'photo' | 'vocal' | 'texte'

export interface CourseDoc {
  id: string
  name: string
  kind: DocKind
  size: number
  createdAt: number
}

export type Semester = 1 | 2

export interface Course {
  id: string
  name: string
  subject: string
  cover: Cover
  /** null : cours hors programme. */
  semester: Semester | null
  createdAt: number
  docs: CourseDoc[]
}

export interface Status {
  transcription: boolean
  audioMinutesToday: number
  audioMinutesPerDay: number
}

export interface MicReport {
  deviceId: string
  /** Change à chaque ouverture de l'app : sert à prouver que le micro survit à un redémarrage. */
  launchId: string
  ok: boolean
  standalone: boolean
  userAgent: string
  sampleRate: number
  durationMs: number
  /** Part du son attendu réellement reçue, de 0 à 1. */
  received: number
  peak: number
  heard: boolean
  wakeLock: boolean
  interruptions: string[]
  wordsFound: number | null
  wordsTotal: number
  error: string | null
  /** Sa réponse après réécoute : null tant qu'elle n'a pas répondu. */
  soundsClear: boolean | null
}

export interface SavedMicReport extends MicReport {
  id: string
  createdAt: number
}

export const MAX_FILE_BYTES = 100 * 1024 * 1024
