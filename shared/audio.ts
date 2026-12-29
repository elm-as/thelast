/**
 * Choisit où couper un son trop long : au creux le plus silencieux entre deux bornes,
 * pour ne pas trancher un mot. `levels` est le volume de chaque fenêtre successive.
 */
export function quietestCut(levels: ArrayLike<number>, from: number, to: number): number {
  const last = Math.min(to, levels.length - 1)
  let best = last
  let lowest = Infinity
  for (let i = Math.max(1, from); i < last; i++) {
    const around = levels[i - 1]! + levels[i]! * 2 + levels[i + 1]!
    if (around <= lowest) {
      lowest = around
      best = i
    }
  }
  return best
}

export function wavHeader(dataBytes: number, rate: number): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(44))
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  return new Uint8Array(view.buffer)
}
