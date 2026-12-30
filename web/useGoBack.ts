import { useNavigate } from 'react-router'

/** Revient à l'écran d'avant, ou à `fallback` si l'app s'est ouverte ici. */
export function useGoBack(fallback: string) {
  const navigate = useNavigate()
  return () => void ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(fallback, { replace: true }))
}
