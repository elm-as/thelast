import { useEffect, useRef } from 'react'

const ROWS = 3
/** Un point tous les 160 ms : assez pour suivre les phrases, sans dentelle. */
const STEP_MS = 160

function smooth(context: CanvasRenderingContext2D, points: [number, number][]) {
  for (let i = 0; i < points.length - 1; i++) {
    const [x, y] = points[i]!
    const [nextX, nextY] = points[i + 1]!
    context.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2)
  }
  context.lineTo(...points.at(-1)!)
}

/** Le trait de surligneur avance avec le temps et s'épaissit avec la voix. Page pleine : il recommence en haut. */
export function VoiceStroke({ levels, maxMs, elapsed }: { levels: number[]; maxMs: number; elapsed: () => number }) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')!
    const style = getComputedStyle(element)
    const ink = style.getPropertyValue('--stabilo').trim()
    const rule = style.getPropertyValue('--line').trim()
    const thickness: number[] = []
    let frame = 0

    const draw = () => {
      const ratio = window.devicePixelRatio || 1
      const { clientWidth: width, clientHeight: height } = element
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio)
        element.height = Math.round(height * ratio)
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)

      const rowHeight = height / ROWS
      const msPerBlock = levels.length ? elapsed() / levels.length : 0
      const perRow = maxMs / ROWS
      const now = elapsed()
      const pageStart = Math.floor(now / maxMs) * maxMs

      for (let row = 0; row < ROWS; row++) {
        const middle = rowHeight * (row + 0.5)
        context.fillStyle = rule
        context.fillRect(0, middle - 0.5, width, 1)
      }

      const perStep = msPerBlock ? Math.max(1, STEP_MS / msPerBlock) : 1
      while ((thickness.length + 1) * perStep <= levels.length) {
        const index = thickness.length
        const group = levels.slice(Math.floor(index * perStep), Math.ceil((index + 1) * perStep))
        const loudness = Math.min(1, Math.sqrt(group.reduce((sum, level) => sum + level, 0) / group.length / 0.14))
        thickness.push((thickness[index - 1] ?? 0) * 0.5 + loudness * 0.5)
      }

      context.fillStyle = ink
      for (let row = 0; row < ROWS; row++) {
        const from = pageStart + row * perRow
        if (now <= from || !thickness.length) break
        const first = Math.floor(from / STEP_MS)
        const last = Math.min(thickness.length - 1, Math.ceil((from + perRow) / STEP_MS))
        if (first > last) break
        const middle = rowHeight * (row + 0.5)
        const top: [number, number][] = []
        const bottom: [number, number][] = []
        for (let i = first; i <= last; i++) {
          const x = Math.min(width, Math.max(0, ((i * STEP_MS - from) / perRow) * width))
          const half = 1.5 + thickness[i]! * (rowHeight * 0.4)
          // Décalage haut/bas : la pointe biseautée du surligneur.
          top.push([x + half * 0.3, middle - half])
          bottom.push([x - half * 0.3, middle + half])
        }
        context.beginPath()
        context.moveTo(...top[0]!)
        smooth(context, top)
        context.lineTo(...bottom.at(-1)!)
        smooth(context, bottom.reverse())
        context.closePath()
        context.fill()
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [levels, maxMs, elapsed])

  return <canvas ref={canvas} className="voice-stroke" aria-hidden="true" />
}
