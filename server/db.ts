import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Course, CourseDoc, Cover, DocKind, MicReport, SavedMicReport, Semester } from '../shared/types.ts'
import { config } from './config.ts'
import { programmeCourses } from './programme.ts'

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

const toDoc = (row: Row): CourseDoc => ({
  id: row.id as string,
  name: row.name as string,
  kind: row.kind as DocKind,
  size: row.size as number,
  createdAt: row.created_at as number,
})

const toCourse = (row: Row, docs: CourseDoc[]): Course => ({
  id: row.id as string,
  name: row.name as string,
  subject: row.subject as string,
  cover: row.cover as Cover,
  semester: row.semester as Semester | null,
  createdAt: row.created_at as number,
  docs,
})

export function listCourses(): Course[] {
  const byCourse = new Map<string, CourseDoc[]>()
  for (const row of db.prepare('SELECT * FROM docs ORDER BY created_at').all() as Row[]) {
    const id = row.course_id as string
    byCourse.set(id, [...(byCourse.get(id) ?? []), toDoc(row)])
  }
  const rows = db.prepare('SELECT * FROM courses ORDER BY created_at DESC').all() as Row[]
  return rows.map((row) => toCourse(row, byCourse.get(row.id as string) ?? []))
}

export function getCourse(id: string): Course | null {
  const row = db.prepare('SELECT * FROM courses WHERE id = ?').get(id) as Row | undefined
  if (!row) return null
  const docs = db.prepare('SELECT * FROM docs WHERE course_id = ? ORDER BY created_at').all(id) as Row[]
  return toCourse(row, docs.map(toDoc))
}

export function insertCourse(course: Omit<Course, 'docs'>) {
  db.prepare('INSERT INTO courses VALUES (?, ?, ?, ?, ?, ?)').run(
    course.id, course.name, course.subject, course.cover, course.semester, course.createdAt,
  )
}

export function updateCourse(id: string, values: Pick<Course, 'name' | 'subject' | 'cover' | 'semester'>) {
  db.prepare('UPDATE courses SET name = ?, subject = ?, cover = ?, semester = ? WHERE id = ?').run(
    values.name, values.subject, values.cover, values.semester, id,
  )
}

export function deleteCourse(id: string) {
  db.prepare('DELETE FROM courses WHERE id = ?').run(id)
}

export function insertDoc(courseId: string, doc: CourseDoc, mime: string) {
  db.prepare('INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    doc.id, courseId, doc.name, doc.kind, mime, doc.size, doc.createdAt,
  )
}

export function getDoc(id: string) {
  const row = db.prepare('SELECT * FROM docs WHERE id = ?').get(id) as Row | undefined
  return row ? { ...toDoc(row), mime: row.mime as string } : null
}

export function deleteDoc(id: string) {
  db.prepare('DELETE FROM docs WHERE id = ?').run(id)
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

// Au tout premier démarrage, l'étagère contient déjà les matières de l'année. Ce qu'elle supprime ne revient pas.
const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
if (version === 0) {
  const now = Date.now()
  db.exec('BEGIN')
  programmeCourses().forEach((course, index) => insertCourse({ id: randomUUID(), ...course, createdAt: now - index }))
  db.exec('PRAGMA user_version = 1; COMMIT')
}
