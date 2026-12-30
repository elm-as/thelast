import { useSyncExternalStore } from 'react'
import type { TrashRef, TrashType } from '../shared/types.ts'
import { api, refreshAll } from './api.ts'

const DONE: Record<TrashType, string> = {
  cours: 'Cours mis à la corbeille', document: 'Document mis à la corbeille', partie: 'Partie mise à la corbeille', point: 'Point mis à la corbeille',
}
const PATH: Record<TrashType, string> = { cours: 'courses', document: 'docs', partie: 'sections', point: 'points' }

export interface Toast {
  id: number
  message: string
  /** Ce que fait « Annuler ». */
  undo?: () => Promise<unknown>
}

// Hors des écrans : le message suit quand la suppression ramène à la page d'avant.
let toast: Toast | null = null
let nextId = 1
const listeners = new Set<() => void>()

function show(next: Toast | null) {
  toast = next
  listeners.forEach((listener) => listener())
}

export const say = (message: string, undo?: Toast['undo']) => show({ id: nextId++, message, undo })
export const closeToast = (id: number) => void (toast?.id === id && show(null))

export const useToast = () =>
  useSyncExternalStore((listener) => (listeners.add(listener), () => void listeners.delete(listener)), () => toast)

/** Renvoie ce qui est vraiment parti : avec le dernier point d'une partie, c'est la partie. */
export async function moveToTrash(type: TrashType, id: string): Promise<TrashRef> {
  const gone = await api<TrashRef>(`/${PATH[type]}/${id}`, 'DELETE')
  say(DONE[gone.type], () => restore(gone))
  return gone
}

export async function restore({ type, id }: TrashRef) {
  await api(`/trash/${type}/${id}/restore`, 'POST')
  await refreshAll()
  say('Remis en place')
}
