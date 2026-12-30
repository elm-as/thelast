import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router'
import { Dialog } from './Dialog.tsx'

/** Empêche de perdre ce qu'elle a écrit. `release` laisse passer, une fois tout enregistré. */
export function useLeaveGuard(dirty: boolean) {
  const released = useRef(false)
  const blocker = useBlocker(() => dirty && !released.current)
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const guard = blocker.state === 'blocked' && (
    <Dialog title="Quitter sans enregistrer ?" action="Quitter" keep="Continuer à écrire" onConfirm={() => blocker.proceed()} onClose={() => blocker.reset()}>
      <p>Tes changements seront perdus.</p>
    </Dialog>
  )
  return { guard, release: () => void (released.current = true) }
}
