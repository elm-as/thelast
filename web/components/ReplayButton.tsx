import { useEffect, useRef, useState } from 'react'
import { seconds } from '../format.ts'

export function ReplayButton({ url, durationMs, onPlayed }: { url: string; durationMs: number; onPlayed: () => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      setProgress(Math.min(1, (audio.current!.currentTime * 1000) / durationMs))
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, durationMs])

  const toggle = () => {
    const player = audio.current!
    if (playing) return player.pause()
    setFailed(false)
    player.play().then(onPlayed, () => setFailed(true))
  }

  return (
    <>
      <button className="replay" onClick={toggle}>
        <span className="replay-fill" style={{ transform: `scaleX(${progress})` }} />
        <svg className="replay-icon" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
          <path d={playing ? 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z' : 'M8 4.8v14.4L19.5 12z'} />
        </svg>
        <span>{playing ? 'Pause' : 'Réécouter'}</span>
        <span className="replay-time">{seconds(durationMs)}</span>
      </button>
      {failed && <p className="field-error" role="alert">La lecture n’a pas démarré. Touche à nouveau « Réécouter ».</p>}
      <audio ref={audio} src={url} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setProgress(0) }} />
    </>
  )
}
