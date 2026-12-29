import type { MicProblem } from '../audio/capture.ts'

const PROBLEMS: Record<MicProblem, { title: string; help: string }> = {
  refused: { title: 'Le micro est bloqué', help: 'Dans les Réglages de l’iPhone, ouvre Apps, puis Safari, puis Micro, et choisis « Autoriser ». Ferme TheLast, rouvre-la et réessaie.' },
  missing: { title: 'Aucun micro trouvé', help: 'Si tu utilises des écouteurs, débranche-les ou reconnecte-les, puis réessaie.' },
  busy: { title: 'Le micro ne répond pas', help: 'Une autre app l’utilise peut-être (appel, vocal, dictée). Ferme-la, ferme aussi TheLast, puis rouvre et réessaie.' },
  unsupported: { title: 'Ce navigateur ne peut pas enregistrer', help: 'Ouvre TheLast avec Safari, sur une version récente d’iOS.' },
}

export function MicFailed({ problem, onRetry }: { problem: MicProblem; onRetry: () => void }) {
  const { title, help } = PROBLEMS[problem]
  return (
    <section className="stack" role="alert">
      <h1 className="title">{title}</h1>
      <p className="lead">{help}</p>
      <button className="button button-primary" onClick={onRetry}>Réessayer</button>
    </section>
  )
}
