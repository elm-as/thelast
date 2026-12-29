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

/**
 * Retrouve une citation dans un texte, malgré la ponctuation, les accents et la casse.
 * Rend ses positions, ou null si elle n'y est pas.
 */
export function locate(text: string, quote: string): { start: number; end: number } | null {
  const words = tokenize(text)
  const wanted = tokenize(quote).map((token) => token.key)
  if (!wanted.length) return null
  for (let i = 0; i + wanted.length <= words.length; i++) {
    if (wanted.every((key, offset) => words[i + offset]!.key === key))
      return { start: words[i]!.start, end: words[i + wanted.length - 1]!.end }
  }
  return null
}

/** Part des suites de 3 mots de la citation présentes dans le texte, de 0 à 1. */
export function overlap(text: string, quote: string): number {
  const triples = (value: string) => {
    const keys = tokenize(value).map((token) => token.key)
    if (keys.length < 3) return keys.length ? [keys.join(' ')] : []
    return keys.slice(2).map((_, i) => keys.slice(i, i + 3).join(' '))
  }
  const wanted = triples(quote)
  if (!wanted.length) return 0
  const known = new Set(triples(text))
  if (wanted.length === 1) return ` ${tokenize(text).map((t) => t.key).join(' ')} `.includes(` ${wanted[0]} `) ? 1 : 0
  return wanted.filter((triple) => known.has(triple)).length / wanted.length
}
