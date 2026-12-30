import { useState } from 'react'
import { Link } from 'react-router'
import { TRASH_DAYS, type TrashItem } from '../../shared/types.ts'
import { api, refreshAll, useData } from '../api.ts'
import { Dialog } from '../components/Dialog.tsx'
import { Icon } from '../components/Icon.tsx'
import { LoadError } from '../components/Notice.tsx'
import { plural } from '../format.ts'
import { restore, say } from '../trash.ts'

const DAY = 86_400_000

function origin({ type, place, count }: TrashItem) {
  if (type === 'cours') return count ? `Cours, ${plural(count, 'document')}` : 'Cours sans document'
  if (type === 'document') return `Document de ${place}`
  if (type === 'partie') return `Partie de ${place}, ${plural(count, 'point').replace(' ', '\u00a0')}`
  return `Point de « ${place} »`
}

function daysLeft(deletedAt: number) {
  const days = Math.max(0, Math.ceil((deletedAt + TRASH_DAYS * DAY - Date.now()) / DAY))
  return days > 1 ? `Effacé dans ${days} jours` : 'Effacé demain'
}

export function TrashScreen() {
  const { data: items, error, reload } = useData<TrashItem[]>('/trash')
  const [emptying, setEmptying] = useState(false)

  const empty = async () => {
    await api('/trash', 'DELETE')
    await refreshAll()
    setEmptying(false)
    say('Corbeille vidée')
  }

  return (
    <div className="screen screen-narrow">
      <Link to="/reglages" className="back"><Icon name="retour" size={20} />Réglages</Link>
      <h1 className="title">Corbeille</h1>
      {error && <LoadError message={error.message} onRetry={reload} />}
      {items && (
        <p className="lead">{items.length
          ? `Ce que tu supprimes reste ici ${TRASH_DAYS} jours, avec tes résultats.`
          : `Elle est vide. Ce que tu supprimes y reste ${TRASH_DAYS} jours, le temps de changer d’avis.`}</p>
      )}
      {!!items?.length && (
        <>
          <ul className="sheet rows">{items.map((item) => <Item key={item.type + item.id} item={item} />)}</ul>
          <button className="button button-danger" onClick={() => setEmptying(true)}>Vider la corbeille</button>
        </>
      )}
      {emptying && (
        <Dialog title="Vider la corbeille ?" action="Vider la corbeille" onConfirm={empty} onClose={() => setEmptying(false)}>
          <p>{plural(items?.length ?? 0, 'élément sera effacé', 'éléments seront effacés')} pour de bon, avec les fichiers et les résultats. On ne peut pas revenir en arrière.</p>
        </Dialog>
      )}
    </div>
  )
}

function Item({ item }: { item: TrashItem }) {
  const [busy, setBusy] = useState(false)
  const putBack = async () => {
    setBusy(true)
    await restore(item).catch((problem: Error) => {
      say(problem.message)
      setBusy(false)
    })
  }
  return (
    <li className="row trash-item">
      <span className="doc-text">
        <span className="part-name">{item.title}</span>
        <span className="doc-meta">{origin(item)}</span>
        <span className="doc-meta">{daysLeft(item.deletedAt)}</span>
      </span>
      <button className="button button-quiet button-small" onClick={putBack} disabled={busy} aria-label={`Remettre ${item.title}`}>Remettre</button>
    </li>
  )
}
