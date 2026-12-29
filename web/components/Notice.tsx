import type { ReactNode } from 'react'

export function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <p>{children}</p>
      {action}
    </div>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice action={<button className="button button-quiet" onClick={onRetry}>Réessayer</button>}>{message}</Notice>
  )
}
