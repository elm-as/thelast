import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { UnreadableAudio, audioChunks } from './audio.ts'
import * as db from './db.ts'
import { DeepSeekError, askText, readPages, transcribe } from './deepseek.ts'
import { TRASH_DAYS } from '../shared/types.ts'
import { filePath, removeFile } from './files.ts'
import { extractSections, gradeRecitation, splitText, type NewSection } from './study.ts'

const PHOTO = `Recopie fidèlement tout le texte de cette photo de cours, écrit à la main ou imprimé, dans l'ordre de lecture.
Garde les titres, les listes et les abréviations. Écris [illisible] pour un mot que tu ne peux pas lire, ne devine pas.
Réponds seulement avec le texte recopié. S'il n'y a aucun texte, réponds AUCUN TEXTE.`

/** Lance le travail sur chaque élément, `limit` à la fois, en gardant l'ordre des résultats. */
async function pool<T, R>(items: AsyncIterable<T> | Iterable<T>, limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const running = new Set<Promise<void>>()
  let failure: unknown
  let index = 0
  for await (const item of items) {
    if (failure) break
    const at = index++
    const task: Promise<void> = work(item)
      .then((result) => void (results[at] = result), (error) => void (failure ??= error))
      .finally(() => running.delete(task))
    running.add(task)
    if (running.size >= limit) await Promise.race(running)
  }
  await Promise.all(running)
  if (failure) throw failure
  return results
}

type Doc = NonNullable<ReturnType<typeof db.getDoc>>

async function readDoc(doc: Doc, onProgress: (progress: number) => void): Promise<string> {
  if (doc.kind === 'vocal') {
    // Un vocal compressé pèse autour de 16 Ko par seconde ou moins : assez juste pour une barre d'avancement.
    const estimate = Math.max(1, doc.size / 8000 / 95)
    let done = 0
    const texts = await pool(audioChunks(filePath(doc.id)), 3, async ({ wav, heard }) => {
      const text = heard ? await transcribe(wav) : ''
      onProgress(Math.min(0.95, ++done / estimate))
      return text
    })
    return texts.filter(Boolean).join('\n\n')
  }
  if (doc.kind === 'photo') {
    if (doc.mime === 'image/heic') throw new DeepSeekError('Cette photo est au format HEIC. Renvoie-la depuis l’app Photos, ou en JPEG.', false)
    const image = (await readFile(filePath(doc.id))).toString('base64')
    const text = await askText({
      system: PHOTO,
      user: [{ type: 'text', text: 'Voici la photo.' }, { type: 'image_url', image_url: { url: `data:${doc.mime};base64,${image}` } }],
      effort: 'low',
    })
    return /^AUCUN TEXTE/.test(text) ? '' : text
  }
  const extension = { 'application/pdf': 'pdf' }[doc.mime] ?? doc.name.split('.').at(-1)
  const pages = await readPages(await openAsBlob(filePath(doc.id), { type: doc.mime }), `document.${extension}`)
  return pages.filter(Boolean).join('\n\n')
}

const EMPTY: Record<Doc['kind'], string> = {
  pdf: 'Aucun texte lisible dans ce PDF.',
  texte: 'Aucun texte lisible dans ce document.',
  photo: 'Aucun texte lisible sur cette photo. Reprends-la de face, bien éclairée.',
  vocal: 'Aucune voix audible dans ce vocal.',
}

async function processDoc(id: string) {
  const doc = db.getDoc(id)
  // Un document peut être demandé deux fois (relance, corbeille) : une seule lecture suffit.
  if (!doc || (doc.state !== 'waiting' && doc.state !== 'reading')) return
  const started = Date.now()
  db.setDocState(id, 'reading', 0)
  try {
    // Le texte déjà lu est gardé : après une panne, on ne repaie pas la lecture.
    let text = db.getDocText(id)
    if (!text) {
      text = await readDoc(doc, (progress) => db.setDocState(id, 'reading', progress * 0.6))
      if (text.length < 40) throw new DeepSeekError(EMPTY[doc.kind], false)
      db.setDocText(id, text)
    }
    db.setDocState(id, 'reading', 0.6)
    const chunks = splitText(text)
    const known = db.knownPoints(doc.courseId)
    let done = 0
    const parts = await pool(chunks, 3, async (chunk) => {
      const sections = await extractSections(chunk, doc.courseName, known)
      db.setDocState(id, 'reading', 0.6 + (0.4 * ++done) / chunks.length)
      return sections
    })
    const sections: NewSection[] = parts.flat()
    // Rien de nouveau par rapport à ce qui est déjà relevé : c'est une lecture réussie.
    if (!sections.length && !known.length) throw new DeepSeekError('Je n’ai trouvé aucune notion à apprendre dans ce document.', false)
    // Elle a pu supprimer le document pendant la lecture.
    if (db.getDoc(id)) db.saveSections(doc.courseId, id, sections)
    console.log(`Document lu : ${doc.kind}, ${text.length} caractères, ${sections.length} parties, ${Math.round((Date.now() - started) / 1000)} s`)
  } catch (error) {
    if (!(error instanceof DeepSeekError) && !(error instanceof UnreadableAudio)) console.error('Lecture du document', error)
    const message = error instanceof DeepSeekError ? error.message
      : error instanceof UnreadableAudio ? 'Ce vocal est illisible. Renvoie-le depuis Dictaphone ou WhatsApp.'
      : 'La lecture a échoué. Réessaie.'
    db.setDocState(id, 'failed', 0, message)
  }
}

let reading: Promise<void> = Promise.resolve()

/** Un document à la fois : le serveur est petit, et l'ordre d'arrivée est respecté. */
export function queueDoc(id: string) {
  reading = reading.then(() => processDoc(id)).catch((error) => console.error(error))
  return reading
}

const grading = new Set<string>()

export async function gradeAttempt(id: string) {
  const attempt = db.getAttempt(id)
  if (!attempt || attempt.state !== 'grading' || grading.has(id)) return
  grading.add(id)
  const points = db.getAttemptPoints(id)
  const started = Date.now()
  try {
    if (!points.length) throw new DeepSeekError('Ces points n’existent plus dans le cours.', false)
    if (attempt.transcript.length < 3) throw new DeepSeekError('Je n’ai rien entendu. Vérifie le micro et recommence.', false)
    const grades = await gradeRecitation(points, attempt.transcript, attempt.title)
    db.saveGrades(id, grades, Date.now())
    console.log(`Récitation corrigée : ${points.length} points, ${Math.round((Date.now() - started) / 1000)} s`)
  } catch (error) {
    if (!(error instanceof DeepSeekError)) console.error('Correction', error)
    db.failAttempt(id, error instanceof DeepSeekError ? error.message : 'La correction a échoué. Réessaie.')
  } finally {
    grading.delete(id)
  }
}

/** Efface pour de bon, fichiers compris. */
export const emptyTrash = (before: number) => Promise.all(db.purge(before).map(removeFile))

export const emptyOldTrash = () => emptyTrash(Date.now() - TRASH_DAYS * 86_400_000)

/** Après un redémarrage ou une sortie de corbeille, on reprend ce qui était en cours. */
export function resumeWork() {
  for (const id of db.pendingDocs()) void queueDoc(id)
  for (const id of db.gradingAttempts()) void gradeAttempt(id)
}
