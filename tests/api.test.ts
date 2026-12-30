import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'thelast-'))
process.env.ACCESS_CODE = 'code-de-test'
process.env.SESSION_SECRET = 'x'.repeat(40)
process.env.DEEPSEEK_API_KEY = ''
const { app } = await import('../server/app.ts')

const json = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const login = await app.request('/api/session', json({ code: 'Code-de-test ' }))
const cookie = login.headers.get('set-cookie')!.split(';')[0]!
const call = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { ...(init.headers as Record<string, string>), cookie } })

test('sans session, rien ne sort', async () => {
  for (const path of ['/api/courses', '/api/status', '/api/mic-reports', '/api/docs/x'])
    assert.equal((await app.request(path)).status, 401)
  assert.equal((await app.request('/api/courses', { headers: { cookie: 'thelast_session=9999999999999.faux' } })).status, 401)
})

test('l’étagère contient déjà le programme de l’année', async () => {
  const courses = await (await call('/api/courses')).json()
  assert.equal(courses.length, 15)
  assert.equal(courses[0].name, 'Droit des personnes')
  for (const semester of [1, 2]) {
    const credits = courses.filter((c: any) => c.semester === semester).map((c: any) => Number(c.subject.match(/(\d+) crédits/)[1]))
    assert.equal(credits.reduce((a: number, b: number) => a + b), 30)
  }
})

test('un cours se crée, reçoit un PDF, le rend par morceaux, se renomme, puis se supprime sans être perdu', async () => {
  const course = await (await call('/api/courses', json({ name: ' Obligations ', subject: 'L2', cover: 'marine' }))).json()
  assert.equal(course.name, 'Obligations')

  const content = '%PDF-1.4 contenu du cours'
  const upload = await call(`/api/courses/${course.id}/docs?name=${encodeURIComponent('Séance 1.pdf')}`, { method: 'POST', body: content })
  assert.equal(upload.status, 201)
  const doc = await upload.json()
  assert.equal(doc.kind, 'pdf')
  assert.equal(doc.name, 'Séance 1.pdf')

  const part = await call(`/api/docs/${doc.id}`, { headers: { range: 'bytes=0-4' } })
  assert.equal(part.status, 206)
  assert.equal(await part.text(), '%PDF-')
  assert.equal(await (await call(`/api/docs/${doc.id}`)).text(), content)
  assert.equal((await call(`/api/docs/${doc.id}`, { headers: { range: 'bytes=999-' } })).status, 416)

  const rename = (name: string) => call(`/api/docs/${doc.id}`, { method: 'PATCH', body: JSON.stringify({ name }) })
  assert.equal((await rename('  ')).status, 400)
  assert.equal((await rename('La personnalité')).status, 204)
  assert.equal((await (await call(`/api/courses/${course.id}`)).json()).docs[0].name, 'La personnalité.pdf')

  const removed = await (await call(`/api/courses/${course.id}`, { method: 'DELETE' })).json()
  assert.deepEqual(removed, { type: 'cours', id: course.id })
  assert.equal((await call(`/api/docs/${doc.id}`)).status, 404)
  assert.equal((await call(`/api/courses/${course.id}`)).status, 404)
  const [item] = await (await call('/api/trash')).json()
  assert.deepEqual([item.title, item.count], ['Obligations', 1])

  assert.equal((await call(`/api/trash/cours/${course.id}/restore`, { method: 'POST' })).status, 204)
  assert.equal(await (await call(`/api/docs/${doc.id}`)).text(), content)

  // Vider la corbeille efface vraiment, fichier compris.
  await call(`/api/courses/${course.id}`, { method: 'DELETE' })
  const file = join(process.env.DATA_DIR!, 'files', doc.id)
  assert.ok(existsSync(file))
  assert.equal((await call('/api/trash', { method: 'DELETE' })).status, 204)
  assert.ok(!existsSync(file))
  assert.equal((await call(`/api/trash/cours/${course.id}/restore`, { method: 'POST' })).status, 404)
  assert.equal((await call('/api/trash/users/x/restore', { method: 'POST' })).status, 404)
})

test('un faux PDF est refusé et ne reste pas dans le cours', async () => {
  const course = await (await call('/api/courses', json({ name: 'Pénal' }))).json()
  const upload = await call(`/api/courses/${course.id}/docs?name=cours.pdf`, { method: 'POST', body: '<script>alert(1)</script>' })
  assert.equal(upload.status, 415)
  assert.equal((await (await call(`/api/courses/${course.id}`)).json()).docs.length, 0)
})

test('sans clé DeepSeek, la transcription le dit clairement', async () => {
  const response = await call('/api/transcribe', { method: 'POST', body: new Uint8Array(100) })
  assert.equal(response.status, 503)
})

test('après 8 codes faux, même le bon code attend', async () => {
  for (let i = 0; i < 8; i++) assert.equal((await app.request('/api/session', json({ code: 'non' }))).status, 401)
  assert.equal((await app.request('/api/session', json({ code: 'code-de-test' }))).status, 429)
})
