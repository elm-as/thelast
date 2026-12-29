import { Link } from 'react-router'
import { Icon } from '../components/Icon.tsx'
import { InstallSteps } from '../components/InstallSteps.tsx'

export function InstallScreen() {
  return (
    <div className="screen screen-narrow">
      <Link to="/reglages" className="back"><Icon name="retour" size={20} />Réglages</Link>
      <h1 className="title">Mettre TheLast sur l’écran d’accueil</h1>
      <p className="lead">Tu auras l’icône, le plein écran, et ton code restera enregistré.</p>
      <div className="sheet"><InstallSteps /></div>
    </div>
  )
}
