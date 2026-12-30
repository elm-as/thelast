export const COVERS = ['rouge', 'marine', 'sapin', 'prune', 'ardoise', 'ocre'] as const
export type Cover = (typeof COVERS)[number]

export type DocKind = 'pdf' | 'photo' | 'vocal' | 'texte'

/** waiting et reading : l'IA n'a pas fini. ready : les points à savoir sont prêts. */
export type DocState = 'waiting' | 'reading' | 'ready' | 'failed'

export interface CourseDoc {
  id: string
  name: string
  kind: DocKind
  size: number
  createdAt: number
  state: DocState
  /** Avancement de la lecture, de 0 à 1. */
  progress: number
  error: string | null
  /** Ce que la dernière correction du texte a changé. */
  note: string | null
}

export type Semester = 1 | 2

export const VERDICTS = ['acquis', 'incomplet', 'faux', 'oublie', 'a_verifier'] as const
export type Verdict = (typeof VERDICTS)[number]

/** Une partie du cours, assez courte pour être récitée d'une traite. */
export interface Section {
  id: string
  courseId: string
  docId: string
  title: string
  /** Donné par l'IA quand le cours a beaucoup de parties. */
  chapter: string | null
  /** Dernier verdict de chaque point, dans l'ordre du cours. null : jamais récité. */
  marks: (Verdict | null)[]
}

/** À partir de ce nombre de parties, un cours est rangé par chapitres. */
export const CHAPTERS_FROM = 9

/** Ce qu'elle peut réécrire dans un point. */
export type PointText = Pick<Point, 'title' | 'question' | 'expected' | 'hint' | 'essential'>

export interface DocText {
  text: string
  /** Le texte lu par l'IA, si elle l'a corrigé depuis. */
  original: string | null
}

export interface Point {
  id: string
  sectionId: string
  title: string
  question: string
  /** Ce qu'il faut savoir dire, d'après son cours. */
  expected: string
  hint: string
  essential: boolean
  mark: Verdict | null
  dueAt: number | null
}

export interface Course {
  id: string
  name: string
  subject: string
  cover: Cover
  /** null : cours hors programme. */
  semester: Semester | null
  createdAt: number
  docs: CourseDoc[]
  sections: Section[]
}

export interface SectionDetail {
  section: Section
  courseName: string
  cover: Cover
  points: Point[]
  attempts: AttemptSummary[]
}

export type AttemptState = 'recording' | 'grading' | 'done' | 'failed'

export interface AttemptSummary {
  id: string
  state: AttemptState
  createdAt: number
  acquired: number
  total: number
}

export interface Result {
  point: Point
  verdict: Verdict
  /** Ses mots exacts, retrouvés dans la transcription. */
  evidence: string
  /** Ce qui manque ou ce qui est inexact. */
  missing: string
}

export interface Attempt {
  id: string
  state: AttemptState
  createdAt: number
  courseId: string
  sectionId: string
  title: string
  transcript: string
  error: string | null
  results: Result[]
}

export interface ReviewPoint extends Point {
  courseName: string
  cover: Cover
}

export interface Review {
  points: ReviewPoint[]
  /** Nombre total de points à revoir, au-delà de ceux envoyés. */
  total: number
  /** Prochaine échéance quand il n'y a rien à revoir. */
  nextAt: number | null
}

export const TRASH_TYPES = ['cours', 'document', 'partie', 'point'] as const
export type TrashType = (typeof TRASH_TYPES)[number]

export interface TrashRef {
  type: TrashType
  id: string
}

export interface TrashItem extends TrashRef {
  title: string
  /** Le cours ou la partie d'où il vient. Vide pour un cours. */
  place: string
  /** Documents d'un cours, points d'une partie. */
  count: number
  deletedAt: number
}

export const TRASH_DAYS = 30

export interface Status {
  ai: boolean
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
