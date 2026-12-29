import { useState, type FormEvent } from 'react'
import { api } from '../api.ts'
import { InstallSteps } from '../components/InstallSteps.tsx'
import { isIOS, isStandalone } from '../device.ts'

export function Entrance({ onOpen }: { onOpen: () => void }) {
  // L'app installée ne partage pas la session de Safari : on installe d'abord, on tape le code une seule fois.
  const [installing, setInstalling] = useState(isIOS && !isStandalone)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/session', 'POST', { code })
      onOpen()
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="entrance">
      <div className="entrance-book">
        <span className="entrance-tabs" aria-hidden="true">
          <span className="onglet kind-pdf" /><span className="onglet kind-vocal" /><span className="onglet kind-photo" />
        </span>
        <div className="entrance-cover">
          <h1>The<br />Last</h1>
          <p>Dépose tes cours. Récite-les à voix haute. Vois ce qui manque.</p>
        </div>
      </div>
      {installing ? (
        <section className="entrance-panel">
          <h2>Installe l’app d’abord</h2>
          <InstallSteps />
          <p className="hint">Ouvre ensuite TheLast depuis son icône.</p>
          <button className="button button-quiet" onClick={() => setInstalling(false)}>Continuer dans Safari</button>
        </section>
      ) : (
        <form className="entrance-panel" onSubmit={submit}>
          <label className="field">
            <span>Ton code</span>
            <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="current-password"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
              aria-invalid={!!error} aria-describedby={error ? 'code-error' : undefined} />
          </label>
          {error && <p id="code-error" className="field-error" role="alert">{error}</p>}
          <button className="button button-primary" disabled={!code.trim() || busy}>{busy ? 'Ouverture…' : 'Ouvrir'}</button>
        </form>
      )}
    </main>
  )
}
