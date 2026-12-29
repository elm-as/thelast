import { Link } from 'react-router'
import type { SavedMicReport, Status } from '../../shared/types.ts'
import { SESSION_LOST, api, useData } from '../api.ts'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { isStandalone } from '../device.ts'
import { dayAndTime, seconds } from '../format.ts'

export function SettingsScreen() {
  const status = useData<Status>('/status')
  const reports = useData<SavedMicReport[]>('/mic-reports')

  const leave = async () => {
    await api('/session', 'DELETE').catch(() => {})
    window.dispatchEvent(new Event(SESSION_LOST))
  }

  return (
    <div className="screen screen-narrow">
      <h1 className="title">Réglages</h1>
      {status.error && <LoadError message={status.error.message} onRetry={status.reload} />}

      <section className="group">
        <h2>L’app</h2>
        <div className="sheet rows">
          {isStandalone
            ? <div className="row"><span>Écran d’accueil</span><span className="row-value">Installée</span></div>
            : <Link to="/installer" className="row"><span>Mettre sur l’écran d’accueil</span><Icon name="suite" size={18} /></Link>}
          <div className="row">
            <span>Transcription</span>
            <span className="row-value">{!status.data ? '…' : status.data.transcription ? 'Active' : 'Clé DeepSeek manquante'}</span>
          </div>
          {status.data?.transcription && (
            <div className="row">
              <span>Audio transcrit aujourd’hui</span>
              <span className="row-value">{status.data.audioMinutesToday.toLocaleString('fr-FR')} min sur {status.data.audioMinutesPerDay}</span>
            </div>
          )}
        </div>
      </section>

      <section className="group">
        <h2>Tests du micro</h2>
        {reports.error && <LoadError message={reports.error.message} onRetry={reports.reload} />}
        {reports.data?.length === 0 && (
          <div className="sheet rows"><Link to="/micro" className="row"><span>Faire le premier test</span><Icon name="suite" size={18} /></Link></div>
        )}
        {!!reports.data?.length && <div className="sheet rows">{reports.data.map((report) => <Report key={report.id} report={report} />)}</div>}
      </section>

      <button className="button button-quiet" onClick={leave}>Se déconnecter</button>
    </div>
  )
}

function Report({ report }: { report: SavedMicReport }) {
  const verdict = !report.ok ? 'Problème' : report.soundsClear === false ? 'Son mauvais' : 'Bon'
  const facts: [string, string][] = report.error
    ? [['Erreur', report.error]]
    : [
        ['Durée', seconds(report.durationMs)],
        ['Son reçu', `${Math.round(report.received * 100)} %`],
        ['Volume maximum', `${Math.round(report.peak * 100)} %`],
        ['Mots reconnus', report.wordsFound === null ? 'Transcription non faite' : `${report.wordsFound} sur ${report.wordsTotal}`],
        ['Réécoute', report.soundsClear === null ? 'Sans réponse' : report.soundsClear ? 'Nette' : 'Mauvaise'],
        ['Écran gardé allumé', report.wakeLock ? 'Oui' : 'Non'],
        ['Fréquence du micro', `${report.sampleRate} Hz`],
        ['Coupures', report.interruptions.join(' ; ') || 'Aucune'],
      ]
  return (
    <details className="report">
      <summary className="row">
        <span>{dayAndTime(report.createdAt)}</span>
        <span className={verdict === 'Bon' ? 'verdict' : 'verdict verdict-bad'}>{verdict}</span>
      </summary>
      <dl>
        {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        <div><dt>Ouverte depuis</dt><dd>{report.standalone ? 'L’écran d’accueil' : 'Le navigateur'}</dd></div>
        <div><dt>Appareil</dt><dd className="report-agent">{report.userAgent}</dd></div>
      </dl>
    </details>
  )
}
