import { useEffect, useState } from 'react'
import { Icon } from './Icon.tsx'

/** Lit avec la voix française du téléphone : gratuit et sans réseau. */
export function SpeakButton({ text, label }: { text: string; label: string }) {
  const [speaking, setSpeaking] = useState(false)
  useEffect(() => () => window.speechSynthesis?.cancel(), [text])
  if (!('speechSynthesis' in window)) return null

  const toggle = () => {
    speechSynthesis.cancel()
    if (speaking) return setSpeaking(false)
    const speech = new SpeechSynthesisUtterance(text)
    speech.lang = 'fr-FR'
    const voice = speechSynthesis.getVoices().find((item) => item.lang.startsWith('fr'))
    if (voice) speech.voice = voice
    speech.onend = speech.onerror = () => setSpeaking(false)
    setSpeaking(true)
    speechSynthesis.speak(speech)
  }
  return (
    <button className={speaking ? 'round speak is-on' : 'round speak'} onClick={toggle} aria-label={speaking ? 'Arrêter la lecture' : label} aria-pressed={speaking}>
      <Icon name="son" size={22} />
    </button>
  )
}
