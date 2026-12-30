import { useCallback, useEffect, useState } from 'react'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const SESSION_LOST = 'session-perdue'

async function toError(response: Response) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  if (response.status === 401 && !response.url.endsWith('/api/session')) window.dispatchEvent(new Event(SESSION_LOST))
  return new ApiError(response.status, body?.error ?? 'Le serveur ne répond pas correctement. Réessaie dans un instant.')
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const isBlob = body instanceof Blob
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined || isBlob ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : isBlob ? body : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, 'Pas de connexion. Vérifie ton réseau et réessaie.')
  })
  if (!response.ok) throw await toError(response)
  // Certaines réponses confirment sans rien renvoyer (202, 204).
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const cache = new Map<string, unknown>()
const visible = new Set<() => Promise<void>>()

/** Recharge tout ce qui est à l'écran, après une action qui touche plusieurs endroits. */
export const refreshAll = () => Promise.all([...visible].map((reload) => reload()))

/**
 * Affiche tout de suite la dernière version connue, puis la rafraîchit.
 * `fresh` : vient du serveur depuis l'ouverture de l'écran. À attendre avant de laisser modifier.
 */
export function useData<T>(path: string, pollWhile?: (data: T) => boolean) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError; fresh?: boolean }>({ path, data: cache.get(path) as T })
  const reload = useCallback(async () => {
    try {
      const data = await api<T>(path)
      cache.set(path, data)
      setState({ path, data, fresh: true })
    } catch (error) {
      // Supprimé entre-temps : la copie gardée ne doit plus s'afficher.
      const gone = (error as ApiError).status === 404
      if (gone) cache.delete(path)
      setState((previous) => ({ path, fresh: previous.path === path && previous.fresh, data: !gone && previous.path === path ? previous.data : undefined, error: error as ApiError }))
    }
  }, [path])
  useEffect(() => {
    void reload()
    visible.add(reload)
    return () => void visible.delete(reload)
  }, [reload])

  // Tant que l'IA travaille, on redemande où elle en est.
  const waiting = !!pollWhile && state.path === path && !!state.data && pollWhile(state.data)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => !document.hidden && void reload(), 1800)
    return () => clearInterval(timer)
  }, [waiting, reload])

  const current = state.path === path ? state : { path, data: cache.get(path) as T, error: undefined, fresh: false }
  return { data: current.data, error: current.error, fresh: !!current.fresh, reload }
}

export const remember = (path: string, data: unknown) => void cache.set(path, data)
export const forgetAll = () => cache.clear()
