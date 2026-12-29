import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import type { Attempt, Course, CourseDoc, Review, SectionDetail } from '../shared/types.ts'
import { startFake } from './fake-deepseek.ts'

const dir = mkdtempSync(join(tmpdir(), 'thelast-'))
// La base telle qu'elle est déjà en ligne (version 1), avec un cours et un document déposé.
const old = new DatabaseSync(join(dir, 'thelast.db'))
old.exec(`
  CREATE TABLE courses (id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL, cover TEXT NOT NULL, semester INTEGER, created_at INTEGER NOT NULL);
  CREATE TABLE docs (id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);
  INSERT INTO courses VALUES ('c1', 'Droit des personnes', '6 crédits', 'rouge', 1, 1);
  INSERT INTO docs VALUES ('ancien', 'c1', 'Ancien.pdf', 'pdf', 'application/pdf', 10, 1);
  PRAGMA user_version = 1;`)
old.close()

const fake = await startFake()
Object.assign(process.env, {
  DATA_DIR: dir, ACCESS_CODE: 'code-de-test', SESSION_SECRET: 'x'.repeat(40),
  DEEPSEEK_API_KEY: 'cle', DEEPSEEK_BASE_URL: fake.url, RETRY_MS: '5',
})
const { app } = await import('../server/app.ts')
const db = await import('../server/db.ts')
const { checkGrade, splitText } = await import('../server/study.ts')
const { cleanOcr } = await import('../server/deepseek.ts')
const { nextReview } = await import('../server/schedule.ts')
const { audioChunks } = await import('../server/audio.ts')
after(() => fake.close())

const headers = { 'Content-Type': 'application/json' }
const login = await app.request('/api/session', { method: 'POST', body: '{"code":"code-de-test"}', headers })
const cookie = login.headers.get('set-cookie')!.split(';')[0]!
const call = (path: string, method = 'GET', body?: BodyInit) => app.request(`/api${path}`, { method, body, headers: { cookie, ...(typeof body === 'string' && headers) } })
const get = async <T>(path: string) => (await (await call(path)).json()) as T

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 500; i++) {
    const value = await read()
    if (done(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('trop long')
}

async function addDoc(name: string, content: BodyInit) {
  const doc = (await (await call(`/courses/c1/docs?name=${encodeURIComponent(name)}`, 'POST', content)).json()) as CourseDoc
  const course = await until(() => get<Course>('/courses/c1'), (value) => /ready|failed/.test(value.docs.find((item) => item.id === doc.id)!.state))
  return { course, doc: course.docs.find((item) => item.id === doc.id)! }
}

test('la base en ligne est mise à jour sans rien perdre', async () => {
  const course = await get<Course>('/courses/c1')
  assert.equal(course.docs[0]!.name, 'Ancien.pdf')
  assert.equal(course.docs[0]!.state, 'waiting')
  assert.deepEqual(db.pendingDocs(), ['ancien'])
  assert.equal((await get<Course[]>('/courses')).length, 1)
})

test('un PDF devient des parties à réciter, sans le point inventé, même après deux pannes', async () => {
  fake.failNext(503, 2)
  const { course, doc } = await addDoc('Cours.pdf', '%PDF-1.4 x')
  assert.equal(doc.state, 'ready')
  assert.deepEqual(course.sections.map((section) => section.marks.length), [3, 2])
  assert.ok(!db.getDocText(doc.id).includes('｜'))
})

test('une récitation est corrigée, puis programme les révisions', async () => {
  const { sections } = await get<Course>('/courses/c1')
  const { id } = (await (await call('/attempts', 'POST', JSON.stringify({ sectionId: sections[0]!.id }))).json()) as { id: string }
  const wav = new Uint8Array(44 + 3200)
  wav.set((await import('../shared/audio.ts')).wavHeader(3200, 16000))
  assert.equal((await call(`/attempts/${id}/chunks/0`, 'POST', wav)).status, 200)
  assert.equal((await call(`/attempts/${id}/chunks/0`, 'POST', wav)).status, 200)
  assert.equal((await call(`/attempts/${id}/finish`, 'POST')).status, 202)
  const attempt = await until(() => get<Attempt>(`/attempts/${id}`), (value) => value.state !== 'grading')
  assert.equal(attempt.state, 'done')
  assert.equal(attempt.transcript, fake.speech)
  assert.deepEqual(attempt.results.map((result) => result.verdict), ['acquis', 'incomplet', 'oublie'])
  assert.ok(attempt.transcript.includes(attempt.results[1]!.evidence))

  const detail = await get<SectionDetail>(`/sections/${sections[0]!.id}`)
  assert.deepEqual(detail.section.marks, ['acquis', 'incomplet', 'oublie'])
  assert.equal(detail.attempts[0]!.acquired, 1)
  assert.equal((await get<Review>('/review')).total, 0)
  const tomorrow = db.getReview(Date.now() + 24 * 3600 * 1000)
  assert.equal(tomorrow.total, 2)
  assert.equal(tomorrow.points[0]!.title, 'Conditions d’acquisition')
})

test('une correction en panne se relance sans réciter à nouveau', async () => {
  const { sections } = await get<Course>('/courses/c1')
  const { id } = (await (await call('/attempts', 'POST', JSON.stringify({ sectionId: sections[0]!.id }))).json()) as { id: string }
  db.saveChunk(id, 0, fake.speech)
  fake.failNext(500, 3)
  await call(`/attempts/${id}/finish`, 'POST')
  assert.equal((await until(() => get<Attempt>(`/attempts/${id}`), (value) => value.state !== 'grading')).state, 'failed')
  await call(`/attempts/${id}/finish`, 'POST')
  assert.equal((await until(() => get<Attempt>(`/attempts/${id}`), (value) => value.state !== 'grading')).state, 'done')
})

test('un vocal est décodé, transcrit et découpé en points ; un faux vocal est expliqué', async () => {
  const path = join(dir, 'vocal.ogg')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=250', '-c:a', 'libopus', '-b:a', '16k', path])
  const lengths: number[] = []
  for await (const { wav, heard } of audioChunks(path)) {
    lengths.push((wav.length - 44) / 32000)
    assert.ok(heard)
  }
  assert.ok(lengths.every((seconds) => seconds <= 115), String(lengths))
  assert.ok(Math.abs(lengths.reduce((a, b) => a + b) - 250) < 0.5)

  // Le vocal reprend le PDF déjà lu : il est accepté, sans créer de doublons.
  const { course, doc } = await addDoc('Amphi.ogg', readFileSync(path))
  assert.equal(doc.kind, 'vocal')
  assert.equal(doc.state, 'ready')
  assert.equal(course.sections.length, 2)
  const broken = await addDoc('Cassé.ogg', 'OggS mais rien derrière')
  assert.equal(broken.doc.state, 'failed')
  assert.match(broken.doc.error!, /illisible/)
})

test('supprimer un document retire ses parties, et relire un autre les retrouve', async () => {
  const before = await get<Course>('/courses/c1')
  const doc = before.docs.find((item) => item.name === 'Cours.pdf')!
  await call(`/docs/${doc.id}`, 'DELETE')
  const after = await get<Course>('/courses/c1')
  assert.equal(after.sections.length, 0)
  const vocal = before.docs.find((item) => item.name === 'Amphi.ogg')!
  await call(`/docs/${vocal.id}/read`, 'POST')
  const again = await until(() => get<Course>('/courses/c1'), (value) => value.sections.length > 0)
  assert.equal(again.sections[0]!.docId, vocal.id)
})

test('un verdict sans preuve réelle n’est jamais affirmé', () => {
  const said = 'la personnalité s’acquiert à la naissance'
  assert.equal(checkGrade('p', { verdict: 'acquis', preuve: 'l’enfant doit naître viable' }, said).verdict, 'a_verifier')
  assert.equal(checkGrade('p', { verdict: 'faux', preuve: '' }, said).verdict, 'a_verifier')
  assert.equal(checkGrade('p', undefined, said).verdict, 'a_verifier')
  assert.equal(checkGrade('p', { verdict: 'acquis', preuve: 's’acquiert, à la NAISSANCE' }, said).evidence, 's’acquiert à la naissance')
})

test('les révisions s’espacent, et une erreur ramène au lendemain', () => {
  const DAY = 86_400_000
  const now = 1000 * DAY + 5000
  const first = nextReview({ box: 0, dueAt: null }, 'acquis', now)
  assert.equal(first.dueAt, 1002 * DAY)
  assert.deepEqual(nextReview(first, 'acquis', now), first)
  assert.equal(nextReview(first, 'acquis', 1002 * DAY).dueAt, 1007 * DAY)
  assert.deepEqual(nextReview({ box: 4, dueAt: 0 }, 'faux', now), { box: 0, dueAt: 1001 * DAY })
})

test('les longs textes sont coupés sans perte, et l’OCR est nettoyé', () => {
  const long = Array.from({ length: 900 }, (_, i) => `Phrase numéro ${i} du cours.`).join('\n')
  const chunks = splitText(long, 4000)
  assert.ok(chunks.length > 4)
  assert.equal(chunks.join('\n'), long)
  assert.equal(cleanOcr('<｜ref｜>Titre<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>\nSuite'), 'Titre\nSuite')
})
