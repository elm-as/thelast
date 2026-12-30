import { useSyncExternalStore } from 'react'
import { shrinkPhoto } from './photo.ts'
import { MAX_FILE_BYTES } from '../shared/types.ts'

export interface Upload {
  id: number
  courseId: string
  name: string
  /** De 0 à 1. */
  progress: number
  error: string | null
  /** Vrai si le même fichier peut passer au second essai. */
  canRetry: boolean
}

// Hors des écrans : on peut changer de page pendant un envoi sans le perdre.
let uploads: Upload[] = []
let nextId = 1
let queue: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()
const jobs = new Map<number, () => Promise<void>>()

function set(next: Upload[]) {
  uploads = next
  listeners.forEach((listener) => listener())
}

const patch = (id: number, values: Partial<Upload>) =>
  set(uploads.map((upload) => (upload.id === id ? { ...upload, ...values } : upload)))

export const dismissUpload = (id: number) => {
  jobs.delete(id)
  set(uploads.filter((upload) => upload.id !== id))
}

export function retryUpload(id: number) {
  const job = jobs.get(id)
  if (!job) return
  patch(id, { error: null, progress: 0 })
  queue = queue.then(job)
}

export function useUploads(courseId: string) {
  const all = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => uploads,
  )
  return all.filter((upload) => upload.courseId === courseId)
}

export function addFiles(courseId: string, files: File[], onSaved: () => void) {
  const added = files.map((file) => ({ id: nextId++, courseId, name: file.name, progress: 0, error: null as string | null, canRetry: false, file }))
  set([...uploads, ...added.map(({ file: _file, ...upload }) => upload)])
  for (const { id, file: original } of added) {
    const job = async () => {
      const file = await shrinkPhoto(original)
      if (file.size > MAX_FILE_BYTES) return patch(id, { error: 'Ce fichier dépasse 100 Mo.' })
      const problem = await send(courseId, file, (progress) => patch(id, { progress }))
      if (problem) return patch(id, problem)
      onSaved()
      dismissUpload(id)
    }
    jobs.set(id, job)
    queue = queue.then(job)
  }
}

// XMLHttpRequest, car fetch ne donne pas l'avancement d'un envoi.
function send(courseId: string, file: File, onProgress: (progress: number) => void) {
  return new Promise<Pick<Upload, 'error' | 'canRetry'> | null>((resolve) => {
    const request = new XMLHttpRequest()
    request.open('POST', `/api/courses/${courseId}/docs?name=${encodeURIComponent(file.name)}`)
    request.setRequestHeader('Content-Type', 'application/octet-stream')
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total)
    request.onerror = () => resolve({ error: 'L’envoi a été coupé. Vérifie ton réseau.', canRetry: true })
    request.onload = () => {
      if (request.status < 300) return resolve(null)
      const canRetry = request.status >= 500
      try {
        resolve({ error: JSON.parse(request.responseText).error, canRetry })
      } catch {
        resolve({ error: 'L’envoi a échoué.', canRetry: true })
      }
    }
    request.send(file)
  })
}
