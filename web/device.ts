export const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true

export const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)

/** Nouveau à chaque ouverture de l'app. */
export const launchId = crypto.randomUUID()

function stored(key: string, create: () => string) {
  let value = localStorage.getItem(key)
  if (value === null) localStorage.setItem(key, (value = create()))
  return value
}

export const deviceId = () => stored('appareil', () => crypto.randomUUID())

/** Nombre d'ouvertures différentes de l'app où le micro a marché. */
export function recordGoodLaunch() {
  const launches = new Set(JSON.parse(localStorage.getItem('micro-ok') ?? '[]') as string[])
  launches.add(launchId)
  const kept = [...launches].slice(-5)
  localStorage.setItem('micro-ok', JSON.stringify(kept))
  return kept.length
}
