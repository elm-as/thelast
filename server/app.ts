import { randomUUID } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { COVERS, TRASH_TYPES, type Cover, type DocText, type MicReport, type PointText, type Semester, type Status, type TrashType } from '../shared/types.ts'
import { checkCode, closeSession, hasSession, openSession, requireSession, tooManyFailures } from './auth.ts'
import { config } from './config.ts'
import * as db from './db.ts'
import { DeepSeekError, transcribe } from './deepseek.ts'
import { TooLarge, removeFile, saveUpload, sendFile } from './files.ts'
import { emptyTrash, gradeAttempt, queueDoc, resumeWork } from './reader.ts'

const MAX_AUDIO_BYTES = 8 * 1024 * 1024

export const app = new Hono()

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'blob:', 'data:'],
    mediaSrc: ["'self'", 'blob:'],
    fontSrc: ["'self'", 'data:'],
    objectSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
  },
  permissionsPolicy: { microphone: ['self'], camera: [], geolocation: [] },
}))

app.onError((error, c) => {
  console.error(error)
  return c.json({ error: "Le serveur a rencontré un problème. Réessaie dans un instant." }, 500)
})

app.get('/api/health', (c) => c.json({ ok: true }))
app.get('/api/session', (c) => c.json({ open: hasSession(c) }))

app.post('/api/session', bodyLimit({ maxSize: 2048 }), async (c) => {
  if (tooManyFailures()) return c.json({ error: 'Trop d’essais. Réessaie dans 10 minutes.' }, 429)
  const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null
  if (typeof body?.code !== 'string' || !checkCode(body.code))
    return c.json({ error: 'Ce code ne correspond pas. Vérifie-le et réessaie.' }, 401)
  openSession(c)
  return c.json({ open: true })
})

app.delete('/api/session', (c) => {
  closeSession(c)
  return c.json({ open: false })
})

const api = new Hono()
api.use(requireSession)

api.get('/status', (c) => {
  const status: Status = {
    ai: config.deepseekKey !== '',
    audioMinutesToday: Math.round(db.audioMsToday() / 6000) / 10,
    audioMinutesPerDay: config.dailyAudioMinutes,
  }
  return c.json(status)
})

function readCourse(body: unknown) {
  const input = (body ?? {}) as Record<string, unknown>
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : ''
  const subject = typeof input.subject === 'string' ? input.subject.trim().slice(0, 80) : ''
  const cover = COVERS.includes(input.cover as Cover) ? (input.cover as Cover) : 'rouge'
  const semester: Semester | null = input.semester === 1 || input.semester === 2 ? input.semester : null
  return name ? { name, subject, cover, semester } : null
}

const small = bodyLimit({ maxSize: 16 * 1024 })

api.get('/courses', (c) => c.json(db.listCourses()))

api.post('/courses', small, async (c) => {
  const values = readCourse(await c.req.json().catch(() => null))
  if (!values) return c.json({ error: 'Donne un nom au cours.' }, 400)
  const id = randomUUID()
  db.insertCourse({ id, ...values, createdAt: Date.now() })
  return c.json(db.getCourse(id), 201)
})

api.get('/courses/:id', (c) => {
  const course = db.getCourse(c.req.param('id'))
  return course ? c.json(course) : c.json({ error: 'Ce cours n’existe plus.' }, 404)
})

api.put('/courses/:id', small, async (c) => {
  const id = c.req.param('id')
  if (!db.getCourse(id)) return c.json({ error: 'Ce cours n’existe plus.' }, 404)
  const values = readCourse(await c.req.json().catch(() => null))
  if (!values) return c.json({ error: 'Donne un nom au cours.' }, 400)
  db.updateCourse(id, values)
  return c.json(db.getCourse(id))
})

api.put('/courses/:id/chapters', bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
  const id = c.req.param('id')
  if (!db.getCourse(id)) return c.json({ error: 'Ce cours n’existe plus.' }, 404)
  const body = (await c.req.json().catch(() => null)) as { chapters?: unknown } | null
  const entries = Object.entries(body?.chapters && typeof body.chapters === 'object' ? body.chapters : {})
    .map(([section, chapter]): [string, string | null] => [section, chapter === null ? null : field(chapter, 120)])
  if (!entries.length || entries.some(([, chapter]) => chapter === '')) return c.json({ error: 'Donne un nom au chapitre.' }, 400)
  db.placeSections(id, entries)
  return c.body(null, 204)
})

// Supprimer met à la corbeille. La réponse dit ce qui y est parti, pour pouvoir l'annuler.
api.delete('/courses/:id', (c) => c.json(db.trash('cours', c.req.param('id'), Date.now())))
api.delete('/docs/:id', (c) => c.json(db.trash('document', c.req.param('id'), Date.now())))
api.delete('/sections/:id', (c) => c.json(db.trash('partie', c.req.param('id'), Date.now())))
api.delete('/points/:id', (c) => c.json(db.trash('point', c.req.param('id'), Date.now())))

api.get('/trash', (c) => c.json(db.listTrash()))

api.post('/trash/:type/:id/restore', (c) => {
  const type = c.req.param('type') as TrashType
  if (!TRASH_TYPES.includes(type) || !db.restore({ type, id: c.req.param('id') }))
    return c.json({ error: 'Cet élément a été effacé pour de bon.' }, 404)
  // Une lecture ou une correction a pu s'arrêter à cause de la suppression.
  resumeWork()
  return c.body(null, 204)
})

api.delete('/trash', async (c) => {
  await emptyTrash(Date.now())
  return c.body(null, 204)
})

const cleanName = (name: string) => name.replace(/[\p{Cc}/\\]/gu, '').trim()

/** Le fichier arrive brut dans le corps : il va droit sur le disque sans remplir la mémoire. */
api.post('/courses/:id/docs', async (c) => {
  const course = db.getCourse(c.req.param('id'))
  if (!course) return c.json({ error: 'Ce cours n’existe plus.' }, 404)
  const name = cleanName(c.req.query('name') ?? '').slice(-160) || 'Document'
  const body = c.req.raw.body
  if (!body) return c.json({ error: 'Le fichier est vide.' }, 400)

  const id = randomUUID()
  try {
    const { size, type } = await saveUpload(id, body, name)
    if (!type)
      return c.json({ error: 'Format non pris en charge. Choisis un PDF, un Word, un PowerPoint, une photo ou un vocal.' }, 415)
    if (!db.getCourse(course.id)) {
      await removeFile(id)
      return c.json({ error: 'Ce cours n’existe plus.' }, 404)
    }
    const doc = { id, name, kind: type.kind, size, createdAt: Date.now() }
    db.insertDoc(course.id, doc, type.mime)
    void queueDoc(id)
    return c.json(doc, 201)
  } catch (error) {
    if (error instanceof TooLarge) return c.json({ error: 'Ce fichier dépasse 100 Mo.' }, 413)
    throw error
  }
})

api.get('/docs/:id', async (c) => {
  const doc = db.getDoc(c.req.param('id'))
  const file = doc && (await sendFile(doc.id, doc.mime, doc.name, c.req.header('range')))
  return file || c.json({ error: 'Ce document n’existe plus.' }, 404)
})

/** L'extension reste celle du fichier : elle sert à le lire et à l'ouvrir. */
api.patch('/docs/:id', small, async (c) => {
  const doc = db.getDoc(c.req.param('id'))
  if (!doc) return c.json({ error: 'Ce document n’existe plus.' }, 404)
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null
  const name = typeof body?.name === 'string' ? cleanName(body.name).slice(0, 150) : ''
  if (!name) return c.json({ error: 'Donne un nom au document.' }, 400)
  const extension = doc.name.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? ''
  db.renameDoc(doc.id, name.toLowerCase().endsWith(extension.toLowerCase()) ? name : name + extension)
  return c.body(null, 204)
})

api.get('/docs/:id/text', (c) => {
  if (!db.getDoc(c.req.param('id'))) return c.json({ error: 'Ce document n’existe plus.' }, 404)
  const { text, original } = db.getDocText(c.req.param('id'))
  return c.json({ text, original } satisfies DocText)
})

/** Elle corrige ce que l'IA a mal lu ou mal entendu, puis les points concernés sont mis à jour. */
api.put('/docs/:id/text', bodyLimit({ maxSize: 12 * 1024 * 1024 }), async (c) => {
  const id = c.req.param('id')
  const body = (await c.req.json().catch(() => null)) as { text?: unknown } | null
  const doc = db.getDoc(id)
  if (!doc) return c.json({ error: 'Ce document n’existe plus.' }, 404)
  if (doc.state === 'waiting' || doc.state === 'reading') return c.json({ error: 'L’IA lit encore ce document. Réessaie quand elle a fini.' }, 409)
  const text = typeof body?.text === 'string' ? body.text.replace(/\r\n?/g, '\n').trim() : ''
  if (text.length < 40) return c.json({ error: 'Ce texte est trop court pour en tirer des points.' }, 400)
  if (text !== db.getDocText(id).text) {
    db.correctDocText(id, text)
    db.setDocState(id, 'waiting', 0)
    void queueDoc(id)
  }
  return c.body(null, 202)
})

/** Relit un document : après un échec, ou pour retrouver ce qui manque sans toucher au reste. */
api.post('/docs/:id/read', (c) => {
  const doc = db.getDoc(c.req.param('id'))
  if (!doc) return c.json({ error: 'Ce document n’existe plus.' }, 404)
  if (doc.state === 'failed' || doc.state === 'ready') {
    db.setDocState(doc.id, 'waiting', 0)
    void queueDoc(doc.id)
  }
  return c.body(null, 202)
})

api.get('/sections/:id', (c) => {
  const detail = db.getSection(c.req.param('id'))
  return detail ? c.json(detail) : c.json({ error: 'Cette partie n’existe plus.' }, 404)
})

api.patch('/sections/:id', small, async (c) => {
  const title = field(((await c.req.json().catch(() => null)) as { title?: unknown } | null)?.title, 160)
  if (!title) return c.json({ error: 'Donne un nom à la partie.' }, 400)
  return db.renameSection(c.req.param('id'), title) ? c.body(null, 204) : c.json({ error: 'Cette partie n’existe plus.' }, 404)
})

const field = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

api.put('/points/:id', small, async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const values: PointText = {
    title: field(body.title, 160),
    question: field(body.question, 400),
    expected: field(body.expected, 1500),
    hint: field(body.hint, 400),
    essential: body.essential === true,
  }
  if (!values.title || !values.question || !values.expected) return c.json({ error: 'Il faut un titre, une question et une réponse.' }, 400)
  return db.updatePoint(c.req.param('id'), values) ? c.body(null, 204) : c.json({ error: 'Ce point n’existe plus.' }, 404)
})

api.get('/review', (c) => c.json(db.getReview(Date.now())))

api.post('/attempts', small, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { sectionId?: unknown; pointId?: unknown; skip?: unknown } | null
  const target = typeof body?.pointId === 'string' ? { pointId: body.pointId }
    : typeof body?.sectionId === 'string' ? { sectionId: body.sectionId } : {}
  const id = db.createAttempt(target)
  // « Je ne sais pas » : rien à écouter, le point est à revoir demain.
  if (id && body?.skip === true && 'pointId' in target)
    db.saveGrades(id, [{ pointId: String(target.pointId), verdict: 'oublie', evidence: '', missing: '' }], Date.now())
  return id ? c.json({ id }, 201) : c.json({ error: 'Il n’y a plus rien à réciter ici.' }, 404)
})

api.get('/attempts/:id', (c) => {
  const attempt = db.getAttempt(c.req.param('id'))
  return attempt ? c.json(attempt) : c.json({ error: 'Cette récitation n’existe plus.' }, 404)
})

api.delete('/attempts/:id', (c) => {
  db.dropAttempt(c.req.param('id'))
  return c.body(null, 204)
})

const audioBody = bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: (c) => c.json({ error: 'Cet enregistrement est trop long.' }, 413) })

/** Un morceau de récitation. Renvoyer le même numéro le remplace : l'app peut réessayer sans doublon. */
api.post('/attempts/:id/chunks/:position', audioBody, async (c) => {
  const attempt = db.getAttempt(c.req.param('id'))
  const position = Number(c.req.param('position'))
  if (!attempt) return c.json({ error: 'Cette récitation n’existe plus.' }, 404)
  if (!Number.isInteger(position) || position < 0 || position > 500) return c.json({ error: 'Morceau inattendu.' }, 400)
  if (attempt.state !== 'recording') return c.json({ error: 'Cette récitation est déjà terminée.' }, 409)
  return withAi(c, async () => {
    const text = await transcribe(new Uint8Array(await c.req.arrayBuffer()))
    db.saveChunk(attempt.id, position, text)
    return { text }
  })
})

api.post('/attempts/:id/finish', (c) => {
  const id = c.req.param('id')
  if (db.startGrading(id)) void gradeAttempt(id)
  return c.body(null, 202)
})

api.post('/transcribe', audioBody, (c) =>
  withAi(c, async () => ({ text: await transcribe(new Uint8Array(await c.req.arrayBuffer())) })))

async function withAi(c: Context, work: () => Promise<object>) {
  try {
    return c.json(await work())
  } catch (error) {
    if (error instanceof DeepSeekError) return c.json({ error: error.message }, config.deepseekKey ? 502 : 503)
    throw error
  }
}

api.get('/mic-reports', (c) => c.json(db.listMicReports()))

api.post('/mic-reports', small, async (c) => {
  const body = (await c.req.json().catch(() => null)) as MicReport | null
  if (!body || typeof body.deviceId !== 'string' || typeof body.ok !== 'boolean' || !Array.isArray(body.interruptions))
    return c.json({ error: 'Rapport illisible.' }, 400)
  const id = randomUUID()
  db.insertMicReport(id, body, Date.now())
  return c.json({ id }, 201)
})

api.patch('/mic-reports/:id', small, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { soundsClear?: unknown } | null
  if (typeof body?.soundsClear !== 'boolean') return c.json({ error: 'Réponse illisible.' }, 400)
  return db.answerMicReport(c.req.param('id'), body.soundsClear)
    ? c.json({ saved: true })
    : c.json({ error: 'Ce test n’existe plus.' }, 404)
})

app.route('/api', api)
app.all('/api/*', (c) => c.json({ error: 'Adresse inconnue.' }, 404))
