/** Un mot du texte d'origine, avec sa position et sa forme simplifiée. */
interface Token {
  start: number
  end: number
  key: string
}

export interface Segment {
  text: string
  found: boolean
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      key: match[0].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
    })
  }
  return tokens
}

/**
 * Compare un texte lu à voix haute à sa transcription, en gardant l'ordre des mots
 * (plus longue sous-suite commune). Les mots en trop ne pénalisent pas.
 */
export function matchReading(reference: string, spoken: string) {
  const ref = tokenize(reference)
  const said = tokenize(spoken)
  const rows = Array.from({ length: ref.length + 1 }, () => new Uint16Array(said.length + 1))

  for (let i = ref.length - 1; i >= 0; i--) {
    for (let j = said.length - 1; j >= 0; j--) {
      rows[i]![j] =
        ref[i]!.key === said[j]!.key
          ? rows[i + 1]![j + 1]! + 1
          : Math.max(rows[i + 1]![j]!, rows[i]![j + 1]!)
    }
  }

  const found = new Array<boolean>(ref.length).fill(false)
  let i = 0
  let j = 0
  while (i < ref.length && j < said.length) {
    if (ref[i]!.key === said[j]!.key) {
      found[i] = true
      i++
      j++
    } else if (rows[i + 1]![j]! >= rows[i]![j + 1]!) i++
    else j++
  }

  return {
    found: found.filter(Boolean).length,
    total: ref.length,
    segments: toSegments(reference, ref, found),
  }
}

/** Regroupe les mots voisins de même état, pour un trait de surligneur continu. */
function toSegments(text: string, tokens: Token[], found: boolean[]): Segment[] {
  const segments: Segment[] = []
  const push = (chunk: string, isFound: boolean) => {
    if (!chunk) return
    const last = segments.at(-1)
    if (last && last.found === isFound) last.text += chunk
    else segments.push({ text: chunk, found: isFound })
  }
  let cursor = 0
  tokens.forEach((token, index) => {
    const gapFound = index > 0 && found[index - 1]! && found[index]!
    push(text.slice(cursor, token.start), gapFound)
    push(text.slice(token.start, token.end), found[index]!)
    cursor = token.end
  })
  push(text.slice(cursor), false)
  return segments
}
