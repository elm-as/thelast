import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

interface Props {
  title: string
  children: ReactNode
  /** Ce que fait le bouton principal, avec les mêmes mots que le bouton qui a ouvert la fenêtre. */
  action: string
  keep?: string
  onConfirm: () => unknown
  onClose: () => void
}

/** Une question avant d'agir. Le premier bouton, celui qui a le focus, ne change rien. */
export function Dialog({ title, children, action, keep = 'Annuler', onConfirm, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      await onConfirm()
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => event.target === dialog.current && onClose()}>
      <form onChange={() => setError('')} onSubmit={(event) => { event.preventDefault(); void confirm() }}>
        <h2 id={titleId}>{title}</h2>
        {children}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>{keep}</button>
          <button className="button button-primary" disabled={busy}>{action}</button>
        </div>
      </form>
    </dialog>
  )
}
