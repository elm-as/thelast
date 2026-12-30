import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import type { Attempt, Course, CourseDoc, DocText, Point, Review, SectionDetail, TrashItem, TrashRef } from '../shared/types.ts'
import { COURSE, startFake } from './fake-deepseek.ts'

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
const { changedPart, checkGrade, headings, splitText } = await import('../server/study.ts')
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
  assert.ok(!db.getDocText(doc.id).text.includes('｜'))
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

test('la corbeille : un point, une partie et un document reviennent avec leurs résultats', async () => {
  const course = () => get<Course>('/courses/c1')
  const restore = (type: string, id: string) => call(`/trash/${type}/${id}/restore`, 'POST')
  // Le PDF supprimé au test précédent revient avec ses récitations.
  const pdf = (await get<TrashItem[]>('/trash')).find((item) => item.title === 'Cours.pdf')!
  assert.equal((await restore('document', pdf.id)).status, 204)
  const [first, second] = (await course()).sections.filter((section) => section.docId === pdf.id)
  assert.deepEqual(first!.marks, ['acquis', 'incomplet', 'oublie'])

  const later = Date.now() + 40 * 86_400_000
  const due = db.getReview(later).total
  const points = (await get<SectionDetail>(`/sections/${first!.id}`)).points
  await call(`/points/${points[2]!.id}`, 'DELETE')
  const after = await get<SectionDetail>(`/sections/${first!.id}`)
  assert.equal(after.points.length, 2)
  assert.equal(after.attempts[0]!.total, 2)
  assert.equal(db.getReview(later).total, due - 1)
  assert.equal((await call('/attempts', 'POST', JSON.stringify({ pointId: points[2]!.id }))).status, 404)
  // Ce qu'elle a écarté ne revient pas tout seul avec un autre document.
  assert.ok(db.knownPoints('c1').includes(points[2]!.title))
  await restore('point', points[2]!.id)
  assert.deepEqual((await get<SectionDetail>(`/sections/${first!.id}`)).section.marks, ['acquis', 'incomplet', 'oublie'])

  // Retirer le dernier point retire la partie, et la réponse le dit.
  const [a, b] = (await get<SectionDetail>(`/sections/${second!.id}`)).points
  await call(`/points/${a!.id}`, 'DELETE')
  const last = (await (await call(`/points/${b!.id}`, 'DELETE')).json()) as TrashRef
  assert.deepEqual(last, { type: 'partie', id: second!.id })
  assert.equal((await call(`/sections/${second!.id}`)).status, 404)
  await restore('partie', second!.id)
  assert.equal((await get<SectionDetail>(`/sections/${second!.id}`)).points.length, 1)
  await restore('point', a!.id)
})

test('relire un document retrouve ce qui a été effacé, sans toucher au reste', async () => {
  const course = () => get<Course>('/courses/c1')
  const pdf = (await course()).docs.find((doc) => doc.name === 'Cours.pdf')!
  const vocal = (await course()).docs.find((doc) => doc.name === 'Amphi.ogg')!
  await call(`/docs/${vocal.id}`, 'DELETE')
  const [first, second] = (await course()).sections
  const gone = (await get<SectionDetail>(`/sections/${first!.id}`)).points[1]!
  await call(`/points/${gone.id}`, 'DELETE')
  await call(`/sections/${second!.id}`, 'DELETE')
  await call('/trash', 'DELETE')
  await call(`/docs/${pdf.id}/read`, 'POST')
  const again = await until(course, (value) => value.docs.find((doc) => doc.id === pdf.id)!.state === 'ready')
  assert.deepEqual(again.sections.map((section) => section.marks), [['acquis', 'oublie', null], [null, null]])
  assert.equal(again.sections[0]!.id, first!.id)
})

test('la corbeille se vide seule après 30 jours, pas avant', async () => {
  const { sections } = await get<Course>('/courses/c1')
  await call(`/sections/${sections[1]!.id}`, 'DELETE')
  db.purge(Date.now() - 30 * 86_400_000)
  assert.equal(db.listTrash().length, 1)
  db.purge(Date.now())
  assert.equal(db.listTrash().length, 0)
})

test('un document supprimé pendant sa lecture reprend quand on le remet', async () => {
  const name = 'Interrompu.pdf'
  const doc = (await (await call(`/courses/c1/docs?name=${name}`, 'POST', '%PDF-1.4 y')).json()) as CourseDoc
  await call(`/docs/${doc.id}`, 'DELETE')
  await new Promise((resolve) => setTimeout(resolve, 300))
  await call(`/trash/document/${doc.id}/restore`, 'POST')
  const course = await until(() => get<Course>('/courses/c1'), (value) => value.docs.find((item) => item.id === doc.id)?.state === 'ready')
  assert.ok(course.sections.some((section) => section.docId === doc.id))
})

const json = (path: string, method: string, body: unknown) => call(path, method, JSON.stringify(body))
const points = async () => {
  const { sections } = await get<Course>('/courses/c1')
  return (await Promise.all(sections.map((section) => get<SectionDetail>(`/sections/${section.id}`)))).flatMap((detail) => detail.points)
}

test('un point réécrit garde son résultat, et l’IA ne ramène pas l’ancien', async () => {
  const [point] = await points() as [Point]
  const values = { title: 'Ma définition', question: point.question, expected: 'Mes mots à moi.', hint: '', essential: false }
  assert.equal((await json(`/points/${point.id}`, 'PUT', { ...values, expected: ' ' })).status, 400)
  assert.equal((await json(`/points/${point.id}`, 'PUT', values)).status, 204)
  assert.equal((await json('/points/inconnu', 'PUT', values)).status, 404)
  const after = (await points()).find((item) => item.id === point.id)!
  assert.deepEqual([after.title, after.expected, after.essential, after.mark, after.dueAt], ['Ma définition', 'Mes mots à moi.', false, point.mark, point.dueAt])
  const known = db.knownPoints('c1')
  assert.ok(known.includes(point.title) && known.includes('Ma définition'))

  const { sections } = await get<Course>('/courses/c1')
  assert.equal((await json(`/sections/${sections[0]!.id}`, 'PATCH', { title: 'Début' })).status, 204)
  assert.equal((await get<Course>('/courses/c1')).sections[0]!.title, 'Début')
})

test('corriger un texte mal lu met à jour les points concernés, pas ceux qu’elle a réécrits', async () => {
  const pdf = (await get<Course>('/courses/c1')).docs.find((doc) => doc.name === 'Cours.pdf')!
  const read = await get<DocText>(`/docs/${pdf.id}/text`)
  assert.equal(read.original, null)
  const before = await points()
  const text = read.text.replace('vivant et viable', 'vivant, viable et déclaré')
  assert.notEqual(text, read.text)
  assert.equal((await json(`/docs/${pdf.id}/text`, 'PUT', { text: 'court' })).status, 400)

  // En panne, la correction n'est pas perdue : une relecture la reprend.
  fake.failNext(400, 1)
  assert.equal((await json(`/docs/${pdf.id}/text`, 'PUT', { text })).status, 202)
  assert.equal((await json(`/docs/${pdf.id}/text`, 'PUT', { text })).status, 409)
  const state = (value: Course) => value.docs.find((doc) => doc.id === pdf.id)!
  await until(() => get<Course>('/courses/c1'), (value) => state(value).state === 'failed')
  await call(`/docs/${pdf.id}/read`, 'POST')
  const course = await until(() => get<Course>('/courses/c1'), (value) => state(value).state === 'ready')
  assert.equal(state(course).note, 'Texte enregistré : 1 point mis à jour.')

  const after = await points()
  const changed = after.filter((point, index) => point.expected !== before[index]!.expected)
  assert.deepEqual(changed.map((point) => point.expected), ['Elle s’acquiert à la naissance, si l’enfant naît vivant, viable et déclaré.'])
  assert.deepEqual(after.map((point) => [point.id, point.mark]), before.map((point) => [point.id, point.mark]))
  assert.equal(after[0]!.title, 'Ma définition')
  assert.deepEqual(await get<DocText>(`/docs/${pdf.id}/text`), { text, original: read.text })
})

test('un vocal illisible peut être écrit à la main', async () => {
  const broken = (await get<Course>('/courses/c1')).docs.find((doc) => doc.name === 'Cassé.ogg')!
  assert.deepEqual(await get<DocText>(`/docs/${broken.id}/text`), { text: '', original: null })
  await json(`/docs/${broken.id}/text`, 'PUT', { text: COURSE })
  const course = await until(() => get<Course>('/courses/c1'), (value) => /ready|failed/.test(value.docs.find((doc) => doc.id === broken.id)!.state))
  assert.equal(course.docs.find((doc) => doc.id === broken.id)!.state, 'ready')
})

test('un long cours est rangé par chapitres, et chacun garde sa place ensuite', async () => {
  const pdf = (await get<Course>('/courses/c1')).docs.find((doc) => doc.name === 'Cours.pdf')!
  const part = (name: string) => ({ title: name, points: [{ title: name, question: '?', expected: name, hint: '', essential: true }] })
  assert.ok((await get<Course>('/courses/c1')).sections.every((section) => section.chapter === null))
  db.saveSections('c1', pdf.id, Array.from({ length: 10 }, (_, index) => part(`Partie ${index}`)))
  const { resumeWork } = await import('../server/reader.ts')
  const sorted = (value: Course) => value.sections.every((section) => section.chapter)
  resumeWork()
  const first = await until(() => get<Course>('/courses/c1'), sorted)
  const chapters = first.sections.map((section) => section.chapter)
  assert.equal(new Set(chapters).size, 2)
  assert.equal(chapters.at(-1), 'Titre 2 : Les personnes morales')
  // Une partie de plus ne dérange pas les autres.
  db.saveSections('c1', pdf.id, [part('Tardive')])
  resumeWork()
  const second = await until(() => get<Course>('/courses/c1'), sorted)
  for (const section of first.sections) assert.equal(second.sections.find((item) => item.id === section.id)!.chapter, section.chapter)
})

test('elle range les chapitres à sa façon, et l’IA n’y revient pas', async () => {
  const course = () => get<Course>('/courses/c1')
  const put = (chapters: unknown) => json('/courses/c1/chapters', 'PUT', { chapters })
  const [a, b, ...rest] = (await course()).sections
  assert.equal((await put({ [a!.id]: '  ' })).status, 400)
  assert.equal((await put({})).status, 400)
  assert.equal((await put(null)).status, 400)
  assert.equal((await json('/courses/inconnu/chapters', 'PUT', { chapters: { [a!.id]: 'X' } })).status, 404)
  const other = (await get<Course[]>('/courses')).find((item) => item.id !== 'c1')
    ?? (await (await json('/courses', 'POST', { name: 'Autre' })).json()) as Course
  await json(`/courses/${other.id}/chapters`, 'PUT', { chapters: { [a!.id]: 'Pas le bon cours' } })
  assert.equal((await put({ [a!.id]: ' Mon chapitre ', [b!.id]: 'Mon chapitre' })).status, 204)
  const { resumeWork } = await import('../server/reader.ts')
  resumeWork()
  await new Promise((resolve) => setTimeout(resolve, 200))
  const after = (await course()).sections
  assert.deepEqual(after.map((section) => section.chapter), ['Mon chapitre', 'Mon chapitre', ...rest.map((section) => section.chapter)])
  // Déplacer ne change ni l'ordre des parties, ni leurs résultats.
  assert.deepEqual(after.map((section) => section.marks), [a!, b!, ...rest].map((section) => section.marks))

  const { chaptersOf } = await import('../web/chapters.ts')
  const part = (id: number, chapter: string | null) => ({ id: String(id), courseId: 'c', docId: 'd', title: '', marks: [], chapter })
  const titles = (chapters: (string | null)[]) => chaptersOf(chapters.map((chapter, index) => part(index, chapter))).map(({ title }) => title)
  assert.deepEqual(titles(['C', 'A', 'A', 'B', 'B', 'C', 'C', null]), ['A', 'B', 'C', 'Autres parties'])
})

test('le passage corrigé et le plan du cours sont retrouvés dans le texte', () => {
  const lines = Array.from({ length: 200 }, (_, index) => `Ligne ${index} du cours.`)
  const before = lines.join('\n')
  const after = before.replace('Ligne 100 du', 'Ligne cent du')
  const part = changedPart(before, after, 100)
  assert.ok(part.after.includes('Ligne cent du cours.') && part.before.includes('Ligne 100 du cours.'))
  assert.ok(part.after.length < 400 && part.after.startsWith('Ligne') && part.after.endsWith('cours.'))
  assert.deepEqual(changedPart(before, before), { before: '', after: '' })
  assert.equal(changedPart('', after).after, after)
  assert.ok(changedPart(before, `${before}\nAjout.`).after.endsWith('Ajout.'))
  assert.ok(changedPart('aa', 'aaa').after === 'aaa')
  assert.deepEqual(headings('# Chapitre 1. La personne\nLe chapitre suivant parle.\nTITRE II : La famille\nPartiellement vrai\nChapitre 1. La personne'), ['Chapitre 1. La personne', 'TITRE II : La famille'])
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
