import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  Attempt, AttemptState, AttemptSummary, Course, CourseDoc, Cover, DocKind, DocState, DocText, MicReport, Point, PointText, Review,
  SavedMicReport, Section, SectionDetail, Semester, TrashItem, TrashRef, TrashType, Verdict,
} from '../shared/types.ts'
import { config } from './config.ts'
import { programmeCourses } from '../shared/programme.ts'
import { nextReview } from './schedule.ts'
import type { Grade, NewSection, Revision } from './study.ts'

export const filesDir = join(config.dataDir, 'files')
mkdirSync(filesDir, { recursive: true })

const db = new DatabaseSync(join(config.dataDir, 'thelast.db'))
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    cover TEXT NOT NULL,
    semester INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS docs (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS docs_by_course ON docs(course_id, created_at);
  CREATE TABLE IF NOT EXISTS mic_reports (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audio_usage (
    day TEXT PRIMARY KEY,
    ms INTEGER NOT NULL
  );
`)

type Row = Record<string, string | number | null>

const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }

function transaction(work: () => void) {
  db.exec('BEGIN')
  try {
    work()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

// Version 2 : lecture des documents, récitations et révisions.
if (version < 2) {
  transaction(() => db.exec(`
    ALTER TABLE docs ADD COLUMN state TEXT NOT NULL DEFAULT 'waiting';
    ALTER TABLE docs ADD COLUMN progress REAL NOT NULL DEFAULT 0;
    ALTER TABLE docs ADD COLUMN error TEXT;
    ALTER TABLE docs ADD COLUMN text TEXT;
    CREATE TABLE sections (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE INDEX sections_by_course ON sections(course_id);
    CREATE TABLE points (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      question TEXT NOT NULL,
      expected TEXT NOT NULL,
      hint TEXT NOT NULL,
      essential INTEGER NOT NULL,
      mark TEXT,
      box INTEGER NOT NULL DEFAULT 0,
      due_at INTEGER
    );
    CREATE INDEX points_by_section ON points(section_id, position);
    CREATE INDEX points_by_due ON points(due_at);
    CREATE TABLE attempts (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      whole INTEGER NOT NULL,
      state TEXT NOT NULL,
      error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX attempts_by_section ON attempts(section_id, created_at);
    CREATE TABLE attempt_points (
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      point_id TEXT NOT NULL REFERENCES points(id) ON DELETE CASCADE,
      verdict TEXT,
      evidence TEXT NOT NULL DEFAULT '',
      missing TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (attempt_id, point_id)
    );
    CREATE TABLE attempt_chunks (
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (attempt_id, position)
    );
    CREATE TABLE ai_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
  `))
}

// Version 3 : la corbeille. Rien n'est effacé tout de suite, tout peut être remis.
if (version < 3) {
  transaction(() => db.exec(['courses', 'docs', 'sections', 'points']
    .map((table) => `ALTER TABLE ${table} ADD COLUMN deleted_at INTEGER;`).join('\n')))
}

// Version 4 : chapitres, points réécrits et textes corrigés par elle.
// revised_from : le texte d'avant sa correction, tant que les points n'ont pas suivi.
// read_title : le titre d'origine d'un point qu'elle a réécrit. L'IA n'y touche plus.
if (version < 4) {
  transaction(() => db.exec(`
    ALTER TABLE sections ADD COLUMN chapter TEXT;
    ALTER TABLE points ADD COLUMN read_title TEXT;
    ALTER TABLE docs ADD COLUMN first_text TEXT;
    ALTER TABLE docs ADD COLUMN revised_from TEXT;
    ALTER TABLE docs ADD COLUMN note TEXT;
  `))
}

// Ce qui est visible : ni supprimé, ni rangé dans quelque chose de supprimé.
db.exec(`
  CREATE TEMP VIEW live_docs AS SELECT d.* FROM docs d JOIN courses c ON c.id = d.course_id
    WHERE d.deleted_at IS NULL AND c.deleted_at IS NULL;
  CREATE TEMP VIEW live_sections AS SELECT s.* FROM sections s JOIN live_docs d ON d.id = s.doc_id WHERE s.deleted_at IS NULL;
  CREATE TEMP VIEW live_points AS SELECT p.* FROM points p JOIN live_sections s ON s.id = p.section_id WHERE p.deleted_at IS NULL;
`)

const toDoc = (row: Row): CourseDoc => ({
  id: row.id as string,
  name: row.name as string,
  kind: row.kind as DocKind,
  size: row.size as number,
  createdAt: row.created_at as number,
  state: row.state as DocState,
  progress: row.progress as number,
  error: row.error as string | null,
  note: row.note as string | null,
})

const DOC_COLUMNS = 'id, course_id, name, kind, mime, size, created_at, state, progress, error, note'

const toPoint = (row: Row): Point => ({
  id: row.id as string,
  sectionId: row.section_id as string,
  title: row.title as string,
  question: row.question as string,
  expected: row.expected as string,
  hint: row.hint as string,
  essential: row.essential === 1,
  mark: row.mark as Verdict | null,
  dueAt: row.due_at as number | null,
})

const toCourse = (row: Row, docs: CourseDoc[], sections: Section[]): Course => ({
  id: row.id as string,
  name: row.name as string,
  subject: row.subject as string,
  cover: row.cover as Cover,
  semester: row.semester as Semester | null,
  createdAt: row.created_at as number,
  docs,
  sections,
})

export function listCourses(): Course[] {
  const byCourse = new Map<string, CourseDoc[]>()
  for (const row of db.prepare(`SELECT ${DOC_COLUMNS} FROM live_docs ORDER BY created_at`).all() as Row[]) {
    const id = row.course_id as string
    byCourse.set(id, [...(byCourse.get(id) ?? []), toDoc(row)])
  }
  const rows = db.prepare('SELECT * FROM courses WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Row[]
  const sections = Map.groupBy(listSections(), (section) => section.courseId)
  return rows.map((row) => toCourse(row, byCourse.get(row.id as string) ?? [], sections.get(row.id as string) ?? []))
}

export function getCourse(id: string): Course | null {
  const row = db.prepare('SELECT * FROM courses WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined
  if (!row) return null
  const docs = db.prepare(`SELECT ${DOC_COLUMNS} FROM live_docs WHERE course_id = ? ORDER BY created_at`).all(id) as Row[]
  return toCourse(row, docs.map(toDoc), listSections(id))
}

function listSections(courseId?: string): Section[] {
  const rows = db.prepare(`
    SELECT s.*, (SELECT json_group_array(mark) FROM (SELECT mark FROM live_points WHERE section_id = s.id ORDER BY position)) AS marks
    FROM live_sections s JOIN docs d ON d.id = s.doc_id
    ${courseId ? 'WHERE s.course_id = ?' : ''} ORDER BY d.created_at, s.position
  `).all(...(courseId ? [courseId] : [])) as Row[]
  return rows
    .map((row) => ({
      id: row.id as string,
      courseId: row.course_id as string,
      docId: row.doc_id as string,
      title: row.title as string,
      chapter: row.chapter as string | null,
      marks: JSON.parse(row.marks as string) as (Verdict | null)[],
    }))
    .filter((section) => section.marks.length)
}

export function insertCourse(course: Omit<Course, 'docs' | 'sections'>) {
  db.prepare('INSERT INTO courses (id, name, subject, cover, semester, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    course.id, course.name, course.subject, course.cover, course.semester, course.createdAt,
  )
}

export function updateCourse(id: string, values: Pick<Course, 'name' | 'subject' | 'cover' | 'semester'>) {
  db.prepare('UPDATE courses SET name = ?, subject = ?, cover = ?, semester = ? WHERE id = ?').run(
    values.name, values.subject, values.cover, values.semester, id,
  )
}

export function insertDoc(courseId: string, doc: Omit<CourseDoc, 'state' | 'progress' | 'error' | 'note'>, mime: string) {
  db.prepare('INSERT INTO docs (id, course_id, name, kind, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    doc.id, courseId, doc.name, doc.kind, mime, doc.size, doc.createdAt,
  )
}

export function getDoc(id: string) {
  const row = db.prepare(`
    SELECT ${DOC_COLUMNS.replace(/(\w+)/g, 'd.$1')}, c.name AS course_name
    FROM live_docs d JOIN courses c ON c.id = d.course_id WHERE d.id = ?`).get(id) as Row | undefined
  if (!row) return null
  return { ...toDoc(row), mime: row.mime as string, courseId: row.course_id as string, courseName: row.course_name as string }
}

export function getDocText(id: string): DocText & { revisedFrom: string | null } {
  const row = db.prepare('SELECT text, first_text, revised_from FROM docs WHERE id = ?').get(id) as Row | undefined
  return {
    text: (row?.text as string | null) ?? '',
    original: (row?.first_text as string | null) ?? null,
    revisedFrom: (row?.revised_from as string | null) ?? null,
  }
}

/** Sa version remplace le texte lu. Celle de l'IA est gardée, et les points suivront à la prochaine lecture. */
export const correctDocText = (id: string, text: string) => void db.prepare(`UPDATE docs SET
  first_text = coalesce(first_text, text), revised_from = coalesce(revised_from, text, ''), text = ? WHERE id = ?`).run(text, id)

export const setDocText = (id: string, text: string) => void db.prepare('UPDATE docs SET text = ? WHERE id = ?').run(text, id)

export const setDocState = (id: string, state: DocState, progress: number, error: string | null = null) =>
  void db.prepare('UPDATE docs SET state = ?, progress = ?, error = ?, note = NULL WHERE id = ?').run(state, progress, error, id)

export const pendingDocs = () =>
  (db.prepare("SELECT id FROM live_docs WHERE state IN ('waiting', 'reading') ORDER BY created_at").all() as Row[]).map((row) => row.id as string)

export const renameDoc = (id: string, name: string) => void db.prepare('UPDATE docs SET name = ? WHERE id = ?').run(name, id)

export const finishDoc = (id: string, note: string | null) =>
  void db.prepare("UPDATE docs SET state = 'ready', progress = 1, error = NULL, note = ? WHERE id = ?").run(note, id)

/** Les points d'un document que l'IA peut encore corriger : pas ceux qu'elle a réécrits elle-même. */
export const revisablePoints = (docId: string) =>
  (db.prepare(`SELECT p.* FROM live_points p JOIN sections s ON s.id = p.section_id
    WHERE s.doc_id = ? AND p.read_title IS NULL ORDER BY s.position, p.position`).all(docId) as Row[]).map(toPoint)

export function updatePoint(id: string, values: PointText): boolean {
  return db.prepare(`UPDATE points SET read_title = coalesce(read_title, title), title = ?, question = ?, expected = ?, hint = ?, essential = ?
    WHERE id = (SELECT id FROM live_points WHERE id = ?)`).run(
    values.title, values.question, values.expected, values.hint, values.essential ? 1 : 0, id).changes > 0
}

export const renameSection = (id: string, title: string) =>
  db.prepare('UPDATE sections SET title = ? WHERE id = (SELECT id FROM live_sections WHERE id = ?)').run(title, id).changes > 0

/** Un chapitre déjà donné ne bouge plus : elle retrouve ses parties au même endroit. */
export function saveChapters(chapters: Map<string, string>) {
  const save = db.prepare('UPDATE sections SET chapter = ? WHERE id = ? AND chapter IS NULL')
  transaction(() => chapters.forEach((chapter, id) => save.run(chapter, id)))
}

/** Son propre rangement. null rend la partie à l'IA, pour annuler. */
export function placeSections(courseId: string, chapters: [string, string | null][]) {
  const save = db.prepare('UPDATE sections SET chapter = ? WHERE id = ? AND course_id = ?')
  transaction(() => chapters.forEach(([id, chapter]) => save.run(chapter, id, courseId)))
}

/** Ajoute ce qui vient d'être trouvé. Les parties déjà là gardent leurs points et leurs résultats. */
export function saveSections(courseId: string, docId: string, sections: NewSection[], revisions: Revision[] = []) {
  transaction(() => {
    const revise = db.prepare('UPDATE points SET title = ?, question = ?, expected = ?, hint = ? WHERE id = ? AND read_title IS NULL')
    for (const { pointId, title, question, expected, hint } of revisions) revise.run(title, question, expected, hint, pointId)
    const addSection = db.prepare('INSERT INTO sections (id, course_id, doc_id, title, position) VALUES (?, ?, ?, ?, ?)')
    const addPoint = db.prepare(`INSERT INTO points (id, section_id, position, title, question, expected, hint, essential)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    const same = db.prepare('SELECT id FROM live_sections WHERE doc_id = ? AND title = ? COLLATE NOCASE')
    const nextSection = db.prepare('SELECT coalesce(max(position), -1) + 1 AS position FROM sections WHERE doc_id = ?')
    const nextPoint = db.prepare('SELECT coalesce(max(position), -1) + 1 AS position FROM points WHERE section_id = ?')
    // On cherche avant d'ajouter : deux parties du même nom dans une seule lecture restent séparées.
    const existing = sections.map((section) => (same.get(docId, section.title) as Row | undefined)?.id as string | undefined)
    sections.forEach((section, index) => {
      const sectionId = existing[index] ?? randomUUID()
      if (!existing[index]) addSection.run(sectionId, courseId, docId, section.title, (nextSection.get(docId) as Row).position!)
      const first = (nextPoint.get(sectionId) as Row).position as number
      section.points.forEach((point, position) =>
        addPoint.run(randomUUID(), sectionId, first + position, point.title, point.question, point.expected, point.hint, point.essential ? 1 : 0))
    })
    db.prepare('UPDATE docs SET revised_from = NULL WHERE id = ?').run(docId)
  })
}

export function getSection(id: string): SectionDetail | null {
  const row = db.prepare('SELECT s.course_id, c.name, c.cover FROM live_sections s JOIN courses c ON c.id = s.course_id WHERE s.id = ?').get(id) as Row | undefined
  const section = row && listSections(row.course_id as string).find((item) => item.id === id)
  if (!section) return null
  const points = db.prepare('SELECT * FROM live_points WHERE section_id = ? ORDER BY position').all(id) as Row[]
  const attempts = db.prepare(`
    SELECT a.id, a.state, a.created_at, count(p.point_id) AS total, coalesce(sum(p.verdict = 'acquis'), 0) AS acquired
    FROM attempts a JOIN attempt_points p ON p.attempt_id = a.id JOIN live_points l ON l.id = p.point_id
    WHERE a.section_id = ? AND a.whole = 1
      AND (a.state != 'recording' OR EXISTS (SELECT 1 FROM attempt_chunks k WHERE k.attempt_id = a.id AND k.text != ''))
    GROUP BY a.id ORDER BY a.created_at DESC LIMIT 12`).all(id) as Row[]
  return {
    section,
    courseName: row.name as string,
    cover: row.cover as Cover,
    points: points.map(toPoint),
    attempts: attempts.map((attempt): AttemptSummary => ({
      id: attempt.id as string,
      state: attempt.state as AttemptState,
      createdAt: attempt.created_at as number,
      acquired: attempt.acquired as number,
      total: attempt.total as number,
    })),
  }
}

/**
 * Titres des points déjà relevés dans le cours, pour ne pas les relever deux fois.
 * Ceux de la corbeille comptent : elle les a écartés, ils ne doivent pas revenir seuls.
 * Un point qu'elle a réécrit compte sous ses deux titres.
 */
export const knownPoints = (courseId: string) =>
  (db.prepare('SELECT p.title, p.read_title FROM points p JOIN sections s ON s.id = p.section_id JOIN live_docs d ON d.id = s.doc_id WHERE s.course_id = ? LIMIT 600')
    .all(courseId) as Row[]).flatMap((row) => [...new Set([row.title, row.read_title])].filter(Boolean) as string[])

const TABLES: Record<TrashType, string> = { cours: 'courses', document: 'docs', partie: 'sections', point: 'points' }

/** Met à la corbeille et dit ce qui y est parti : retirer le dernier point d'une partie retire la partie. */
export function trash(type: TrashType, id: string, now: number): TrashRef {
  if (type === 'point') {
    const siblings = db.prepare('SELECT id, section_id FROM live_points WHERE section_id = (SELECT section_id FROM live_points WHERE id = ?)').all(id) as Row[]
    if (siblings.length === 1) return trash('partie', siblings[0]!.section_id as string, now)
  }
  db.prepare(`UPDATE ${TABLES[type]} SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`).run(now, id)
  return { type, id }
}

export const restore = ({ type, id }: TrashRef) =>
  db.prepare(`UPDATE ${TABLES[type]} SET deleted_at = NULL WHERE id = ?`).run(id).changes > 0

/** Un élément rangé dans quelque chose de supprimé n'apparaît pas : il faut d'abord remettre ce qui le contient. */
export function listTrash(): TrashItem[] {
  const rows = db.prepare(`
    SELECT 'cours' AS type, c.id, c.name AS title, '' AS place, c.deleted_at,
      (SELECT count(*) FROM docs d WHERE d.course_id = c.id AND d.deleted_at IS NULL) AS count
      FROM courses c WHERE c.deleted_at IS NOT NULL
    UNION ALL SELECT 'document', d.id, d.name, c.name, d.deleted_at, 0
      FROM docs d JOIN courses c ON c.id = d.course_id WHERE d.deleted_at IS NOT NULL AND c.deleted_at IS NULL
    UNION ALL SELECT 'partie', s.id, s.title, c.name, s.deleted_at,
      (SELECT count(*) FROM points p WHERE p.section_id = s.id AND p.deleted_at IS NULL)
      FROM sections s JOIN live_docs d ON d.id = s.doc_id JOIN courses c ON c.id = s.course_id WHERE s.deleted_at IS NOT NULL
    UNION ALL SELECT 'point', p.id, p.title, s.title, p.deleted_at, 0
      FROM points p JOIN live_sections s ON s.id = p.section_id WHERE p.deleted_at IS NOT NULL
    ORDER BY deleted_at DESC`).all() as Row[]
  return rows.map((row) => ({
    type: row.type as TrashType,
    id: row.id as string,
    title: row.title as string,
    place: row.place as string,
    count: row.count as number,
    deletedAt: row.deleted_at as number,
  }))
}

/** Efface pour de bon ce qui a été supprimé avant cette date. Renvoie les fichiers à retirer du disque. */
export function purge(before: number): string[] {
  const files = db.prepare(`SELECT d.id FROM docs d JOIN courses c ON c.id = d.course_id
    WHERE d.deleted_at <= ? OR c.deleted_at <= ?`).all(before, before) as Row[]
  transaction(() => {
    for (const table of Object.values(TABLES)) db.prepare(`DELETE FROM ${table} WHERE deleted_at <= ?`).run(before)
  })
  return files.map((row) => row.id as string)
}

/** Toute une partie, ou un seul point quand on reprend ce qui manquait. */
export function createAttempt(target: { sectionId?: string; pointId?: string }): string | null {
  const rows = (target.pointId !== undefined
    ? db.prepare('SELECT id, section_id FROM live_points WHERE id = ?').all(target.pointId)
    : db.prepare('SELECT id, section_id FROM live_points WHERE section_id = ?').all(target.sectionId ?? '')) as Row[]
  if (!rows.length) return null
  const id = randomUUID()
  transaction(() => {
    db.prepare("INSERT INTO attempts (id, section_id, whole, state, created_at) VALUES (?, ?, ?, 'recording', ?)").run(
      id, rows[0]!.section_id!, target.pointId ? 0 : 1, Date.now())
    const add = db.prepare('INSERT INTO attempt_points (attempt_id, point_id) VALUES (?, ?)')
    for (const row of rows) add.run(id, row.id!)
  })
  return id
}

export const saveChunk = (attemptId: string, position: number, text: string) =>
  void db.prepare('INSERT OR REPLACE INTO attempt_chunks VALUES (?, ?, ?)').run(attemptId, position, text)

/** Abandonnée avant la fin : il n'y a rien à corriger. */
export const dropAttempt = (id: string) => void db.prepare("DELETE FROM attempts WHERE id = ? AND state = 'recording'").run(id)

export const startGrading = (id: string) =>
  db.prepare("UPDATE attempts SET state = 'grading', error = NULL WHERE id = ? AND state IN ('recording', 'failed')").run(id).changes > 0

export const failAttempt = (id: string, error: string) =>
  void db.prepare("UPDATE attempts SET state = 'failed', error = ? WHERE id = ?").run(error, id)

export const gradingAttempts = () =>
  (db.prepare("SELECT id FROM attempts WHERE state = 'grading'").all() as Row[]).map((row) => row.id as string)

export const getAttemptPoints = (id: string) =>
  (db.prepare('SELECT p.* FROM attempt_points a JOIN live_points p ON p.id = a.point_id WHERE a.attempt_id = ? ORDER BY p.position').all(id) as Row[]).map(toPoint)

export function getAttempt(id: string): Attempt | null {
  const row = db.prepare(`SELECT a.*, s.title, s.course_id FROM attempts a JOIN live_sections s ON s.id = a.section_id WHERE a.id = ?`).get(id) as Row | undefined
  if (!row) return null
  const chunks = db.prepare('SELECT text FROM attempt_chunks WHERE attempt_id = ? ORDER BY position').all(id) as Row[]
  const results = db.prepare(`
    SELECT p.*, a.verdict, a.evidence, a.missing FROM attempt_points a JOIN live_points p ON p.id = a.point_id
    WHERE a.attempt_id = ? AND a.verdict IS NOT NULL ORDER BY p.position`).all(id) as Row[]
  return {
    id,
    state: row.state as AttemptState,
    createdAt: row.created_at as number,
    courseId: row.course_id as string,
    sectionId: row.section_id as string,
    title: row.title as string,
    transcript: chunks.map((chunk) => chunk.text).filter(Boolean).join(' '),
    error: row.error as string | null,
    results: results.map((result) => ({
      point: toPoint(result),
      verdict: result.verdict as Verdict,
      evidence: result.evidence as string,
      missing: result.missing as string,
    })),
  }
}

export function saveGrades(attemptId: string, grades: Grade[], now: number) {
  transaction(() => {
    const save = db.prepare('UPDATE attempt_points SET verdict = ?, evidence = ?, missing = ? WHERE attempt_id = ? AND point_id = ?')
    const read = db.prepare('SELECT box, due_at FROM points WHERE id = ?')
    const remember = db.prepare('UPDATE points SET mark = ?, box = ?, due_at = ? WHERE id = ?')
    for (const { pointId, verdict, evidence, missing } of grades) {
      const point = read.get(pointId) as Row | undefined
      if (!point) continue
      save.run(verdict, evidence, missing, attemptId, pointId)
      const next = nextReview({ box: point.box as number, dueAt: point.due_at as number | null }, verdict, now)
      remember.run(verdict, next.box, next.dueAt, pointId)
    }
    db.prepare("UPDATE attempts SET state = 'done' WHERE id = ?").run(attemptId)
  })
}

export function getReview(now: number, limit = 15): Review {
  const from = 'FROM live_points p JOIN sections s ON s.id = p.section_id JOIN courses c ON c.id = s.course_id'
  // Les essentiels d'abord, puis les plus en retard.
  const rows = db.prepare(`SELECT p.*, c.name AS course_name, c.cover ${from}
    WHERE p.due_at <= ? ORDER BY p.essential DESC, p.due_at, p.position LIMIT ?`).all(now, limit) as Row[]
  const { total } = db.prepare('SELECT count(*) AS total FROM live_points WHERE due_at <= ?').get(now) as { total: number }
  const { next } = db.prepare('SELECT min(due_at) AS next FROM live_points WHERE due_at > ?').get(now) as { next: number | null }
  return {
    points: rows.map((row) => ({ ...toPoint(row), courseName: row.course_name as string, cover: row.cover as Cover })),
    total,
    nextAt: next,
  }
}

export function insertMicReport(id: string, report: MicReport, createdAt: number) {
  db.prepare('INSERT INTO mic_reports VALUES (?, ?, ?)').run(id, JSON.stringify(report), createdAt)
  db.exec(`DELETE FROM mic_reports WHERE id NOT IN
    (SELECT id FROM mic_reports ORDER BY created_at DESC LIMIT 100)`)
}

export function answerMicReport(id: string, soundsClear: boolean) {
  const row = db.prepare('SELECT body FROM mic_reports WHERE id = ?').get(id) as Row | undefined
  if (!row) return false
  const report = { ...(JSON.parse(row.body as string) as MicReport), soundsClear }
  db.prepare('UPDATE mic_reports SET body = ? WHERE id = ?').run(JSON.stringify(report), id)
  return true
}

export function listMicReports(): SavedMicReport[] {
  const rows = db.prepare('SELECT * FROM mic_reports ORDER BY created_at DESC LIMIT 30').all() as Row[]
  return rows.map((row) => ({
    ...(JSON.parse(row.body as string) as MicReport),
    id: row.id as string,
    createdAt: row.created_at as number,
  }))
}

const today = () => new Date().toISOString().slice(0, 10)

export function audioMsToday(): number {
  const row = db.prepare('SELECT ms FROM audio_usage WHERE day = ?').get(today()) as Row | undefined
  return (row?.ms as number) ?? 0
}

export function addAudioMs(ms: number) {
  db.prepare(`INSERT INTO audio_usage VALUES (?, ?)
    ON CONFLICT(day) DO UPDATE SET ms = ms + excluded.ms`).run(today(), Math.round(ms))
}

/** Compte une demande à l'IA. Faux si le plafond du jour est atteint. */
export function takeAiCall(limit: number): boolean {
  const row = db.prepare('SELECT calls FROM ai_usage WHERE day = ?').get(today()) as Row | undefined
  if (((row?.calls as number) ?? 0) >= limit) return false
  db.prepare('INSERT INTO ai_usage VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1').run(today())
  return true
}

// Au tout premier démarrage, l'étagère contient déjà les matières de l'année. Ce qu'elle supprime ne revient pas.
if (version === 0) {
  const now = Date.now()
  transaction(() =>
    programmeCourses().forEach((course, index) => insertCourse({ id: randomUUID(), ...course, createdAt: now - index })))
}
db.exec('PRAGMA user_version = 4')
