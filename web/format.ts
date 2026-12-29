import type { DocKind } from '../shared/types.ts'

export const KIND_LABEL: Record<DocKind, string> = { pdf: 'PDF', photo: 'Photo', vocal: 'Vocal', texte: 'Texte' }

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count > 1 ? many : one}`

export function fileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`
  return `${(bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
}

export const day = (time: number) =>
  new Date(time).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })

export const dayAndTime = (time: number) =>
  new Date(time).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

export const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`
