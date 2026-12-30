import { useEffect, useState } from 'react'
import { closeToast, restore, say, useToast } from '../trash.ts'

/** Le petit message du bas, avec de quoi revenir en arrière tout de suite. */
export function Toasts() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!toast || busy) return
    const timer = setTimeout(() => closeToast(toast.id), toast.undo ? 9000 : 3500)
    return () => clearTimeout(timer)
  }, [toast, busy])

  const undo = async () => {
    setBusy(true)
    await restore(toast!.undo!).catch((problem: Error) => say(problem.message, toast!.undo))
    setBusy(false)
  }

  return (
    <div className="toasts" role="status">
      {toast && (
        <div key={toast.id} className="toast">
          <span>{toast.message}</span>
          {toast.undo && <button onClick={undo} disabled={busy}>Annuler</button>}
        </div>
      )}
    </div>
  )
}
