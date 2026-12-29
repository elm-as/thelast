import { Icon, type IconName } from './Icon.tsx'

const STEPS: { icon: IconName; title: string; detail: string }[] = [
  { icon: 'points', title: 'Touche « ••• » en bas de Safari', detail: 'Si tu vois déjà l’icône Partager, passe directement à la suite.' },
  { icon: 'partager', title: 'Touche « Partager »', detail: 'Le carré avec une flèche vers le haut.' },
  { icon: 'ajout', title: 'Choisis « Sur l’écran d’accueil »', detail: 'Fais défiler la liste si tu ne le vois pas, puis touche « Ajouter ».' },
]

export function InstallSteps() {
  return (
    <ol className="install-steps">
      {STEPS.map(({ icon, title, detail }) => (
        <li key={title}>
          <span className="install-icon"><Icon name={icon} /></span>
          <span><strong>{title}</strong><span>{detail}</span></span>
        </li>
      ))}
    </ol>
  )
}
