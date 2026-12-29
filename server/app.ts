import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { COVERS, type Cover, type MicReport, type Semester, type Status } from '../shared/types.ts'
import { checkCode, closeSession, hasSession, openSession, requireSession, tooManyFailures } from './auth.ts'
import { config } from './config.ts'
import * as db from './db.ts'
import { DeepSeekError, transcribe } from './deepseek.ts'
import { TooLarge, removeFile, saveUpload, sendFile } from './files.ts'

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
    transcription: config.deepseekKey !== '',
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

api.delete('/courses/:id', async (c) => {
  const course = db.getCourse(c.req.param('id'))
  if (course) {
    db.deleteCourse(course.id)
    await Promise.all(course.docs.map((doc) => removeFile(doc.id)))
  }
  return c.body(null, 204)
})

/** Le fichier arrive brut dans le corps : il va droit sur le disque sans remplir la mémoire. */
api.post('/courses/:id/docs', async (c) => {
  const course = db.getCourse(c.req.param('id'))
  if (!course) return c.json({ error: 'Ce cours n’existe plus.' }, 404)
  const name = (c.req.query('name') ?? '').replace(/[\p{Cc}/\\]/gu, '').trim().slice(-160) || 'Document'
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

api.delete('/docs/:id', async (c) => {
  const doc = db.getDoc(c.req.param('id'))
  if (doc) {
    db.deleteDoc(doc.id)
    await removeFile(doc.id)
  }
  return c.body(null, 204)
})

api.post(
  '/transcribe',
  bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: (c) => c.json({ error: 'Cet enregistrement est trop long.' }, 413) }),
  async (c) => {
    if (!config.deepseekKey) return c.json({ error: 'La clé DeepSeek n’est pas encore installée.' }, 503)
    if (db.audioMsToday() >= config.dailyAudioMinutes * 60_000)
      return c.json({ error: 'Le plafond de transcription du jour est atteint. Reviens demain.' }, 429)
    const wav = await c.req.arrayBuffer()
    try {
      const result = await transcribe(wav)
      db.addAudioMs(result.durationMs)
      return c.json({ text: result.text })
    } catch (error) {
      if (error instanceof DeepSeekError) return c.json({ error: error.message }, 502)
      throw error
    }
  },
)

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
