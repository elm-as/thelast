import { locate, overlap } from '../shared/match.ts'
import { VERDICTS, type Point, type Section, type Verdict } from '../shared/types.ts'
import { askJson } from './deepseek.ts'

/** Environ 8 pages : au-delà, l'IA commence à oublier des notions. */
const CHUNK_CHARS = 18_000

export interface NewPoint {
  title: string
  question: string
  expected: string
  hint: string
  essential: boolean
}

export interface NewSection {
  title: string
  points: NewPoint[]
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]).filter((item) => item && typeof item === 'object') : [])

/** Coupe entre deux paragraphes, jamais au milieu d'une phrase si on peut l'éviter. */
export function splitText(source: string, size = CHUNK_CHARS): string[] {
  const chunks: string[] = []
  let rest = source.trim()
  while (rest.length > size * 1.25) {
    const window = rest.slice(0, size)
    const cut = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. ') + 1].find((at) => at > size * 0.6) ?? size
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}

const EXTRACT = `Tu prépares les révisions orales d'une étudiante en Licence 1 de droit à Abidjan, en Côte d'Ivoire.
On te donne un extrait de SON cours. Relève ce qu'elle doit savoir redire de mémoire à l'examen.

Règles :
- Appuie-toi uniquement sur l'extrait. N'ajoute rien, ne complète pas, ne corrige pas le droit : c'est le cours ivoirien qui fait foi, même s'il diffère du droit français.
- Regroupe les points en parties qui suivent le plan du cours, de 4 à 10 points chacune. Une partie doit pouvoir se réciter d'une traite.
- Un point = une seule idée : définition, condition, distinction, règle, article, date, auteur, arrêt, exemple marquant.
- Ignore les consignes pratiques, les sommaires, les bibliographies, les répétitions et les mots parasites d'un enregistrement.
- Elle dépose souvent le même cours sous plusieurs formes (PDF, notes, vocal). Si une liste de points déjà relevés est fournie, ne les répète pas, même formulés autrement : ajoute seulement ce qui est nouveau.
- Si l'extrait ne contient rien à apprendre ou rien de nouveau, renvoie {"parties": []}.
- Écris en français simple. N'utilise jamais de tiret long.

Pour chaque point :
- "titre" : 3 à 8 mots.
- "question" : la question qu'un examinateur poserait à l'oral, sans donner la réponse.
- "attendu" : la réponse complète, en 1 à 3 phrases, avec les termes juridiques du cours.
- "indice" : un coup de pouce court qui ne donne pas la réponse.
- "essentiel" : true si l'oublier serait grave à l'examen, sinon false.
- "extrait" : 8 à 25 mots recopiés à l'identique du cours, qui prouvent ce point.

Réponds en JSON, exactement sous cette forme :
{"parties": [{"titre": "…", "points": [{"titre": "…", "question": "…", "attendu": "…", "indice": "…", "essentiel": true, "extrait": "…"}]}]}`

export async function extractSections(chunk: string, course: string, known: string[]): Promise<NewSection[]> {
  const already = known.length ? `Points déjà relevés dans ses documents :\n${known.map((title) => `- ${title}`).join('\n')}\n\n` : ''
  const answer = await askJson({ system: EXTRACT, user: `Matière : ${course}\n\n${already}Extrait du cours :\n"""\n${chunk}\n"""`, effort: 'low' })
  return list(answer.parties)
    .map((part) => ({
      title: text(part.titre, 160) || 'Partie sans titre',
      points: list(part.points)
        // Un point dont la citation n'existe pas dans son cours est une invention : on l'écarte.
        .filter((point) => overlap(chunk, text(point.extrait, 600)) >= 0.5)
        .map((point) => ({
          title: text(point.titre, 160),
          question: text(point.question, 400),
          expected: text(point.attendu, 1500),
          hint: text(point.indice, 400),
          essential: point.essentiel === true,
        }))
        .filter((point) => point.title && point.question && point.expected),
    }))
    .filter((part) => part.points.length)
}

const REVISE = `Une étudiante en Licence 1 de droit à Abidjan a corrigé le texte d'un de ses cours, mal retranscrit d'une photo ou d'un vocal.
On te donne le passage corrigé, parfois le passage d'avant, et les points à savoir tirés de l'ancien texte.
Trouve les points rendus inexacts ou incomplets par l'erreur de transcription, et réécris-les d'après le passage corrigé.

Règles :
- Ne renvoie que les points à changer. Ceux qui parlent d'autre chose ou qui restent justes ne doivent pas apparaître.
- Appuie-toi uniquement sur le passage corrigé. N'ajoute rien et ne corrige pas le droit : c'est son cours ivoirien qui fait foi.
- Garde les mots du point quand ils sont justes : change seulement ce que la correction impose.
- "question" et "indice" ne donnent pas la réponse. "attendu" : 1 à 3 phrases.
- "extrait" : 8 à 25 mots recopiés à l'identique du passage corrigé, qui prouvent le point réécrit.
- Écris en français simple, sans tiret long.

Réponds en JSON, avec les mêmes numéros. Si rien n'est à changer : {"corrections": []}.
{"corrections": [{"numero": 1, "titre": "…", "question": "…", "attendu": "…", "indice": "…", "extrait": "…"}]}`

export interface Revision extends Omit<NewPoint, 'essential'> {
  pointId: string
}

/** Ce qui a changé entre deux versions d'un texte, avec un peu de contexte autour. */
export function changedPart(before: string, after: string, margin = 600): { before: string; after: string } {
  if (before === after) return { before: '', after: '' }
  const shortest = Math.min(before.length, after.length)
  let start = 0
  while (start < shortest && before[start] === after[start]) start++
  let end = 0
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  // On élargit jusqu'à un début et une fin de ligne : l'IA ne reçoit pas de phrase coupée.
  const from = start > margin ? after.lastIndexOf('\n', start - margin) + 1 : 0
  const stop = end > margin ? after.indexOf('\n', after.length - end + margin) : -1
  const tail = stop < 0 ? 0 : after.length - stop
  return { before: before.slice(from, before.length - tail).trim(), after: after.slice(from, after.length - tail).trim() }
}

export async function revisePoints(points: Point[], passage: string, former: string, course: string): Promise<Revision[]> {
  const known = points.map((point, index) => `${index + 1}. ${point.title}\nQuestion : ${point.question}\nAttendu : ${point.expected}\nIndice : ${point.hint}`).join('\n\n')
  const old = former ? `Passage d'avant, mal retranscrit :\n"""\n${former}\n"""\n\n` : ''
  const answer = await askJson({ system: REVISE, user: `Matière : ${course}\n\n${old}Passage corrigé :\n"""\n${passage}\n"""\n\nPoints à savoir :\n${known}`, effort: 'low' })
  return list(answer.corrections).flatMap((item) => {
    const point = points[Number(item.numero) - 1]
    // Même règle qu'à la lecture : sans citation retrouvée dans son texte, on ne change rien.
    if (!point || overlap(passage, text(item.extrait, 600)) < 0.5) return []
    const revision = {
      pointId: point.id,
      title: text(item.titre, 160) || point.title,
      question: text(item.question, 400) || point.question,
      expected: text(item.attendu, 1500) || point.expected,
      hint: text(item.indice, 400) || point.hint,
    }
    const same = (['title', 'question', 'expected', 'hint'] as const).every((key) => revision[key] === point[key])
    return same ? [] : [revision]
  })
}

const CHAPTERS = `Tu ranges les parties d'un cours de droit (Licence 1, Abidjan) pour qu'une étudiante s'y retrouve sur son téléphone.
On te donne la liste numérotée des parties à réciter, dans l'ordre du cours, et des titres relevés dans ses documents.

Règles :
- Regroupe les parties en chapitres qui suivent le plan du cours, de 3 à 10 parties chacun.
- Reprends les titres du cours quand ils existent, par exemple « Titre 1 : Les personnes physiques ». Sinon, donne un titre court et clair. 80 caractères au plus.
- Chaque partie va dans un seul chapitre, et aucune n'est laissée de côté.
- Si des parties ont déjà un chapitre, noté entre crochets, reprends ce nom à l'identique pour celles qui vont avec.
- Les titres relevés peuvent venir d'un sommaire ou contenir des erreurs de lecture : sers-t'en comme repères.
- N'utilise jamais de tiret long.

Réponds en JSON : {"chapitres": [{"titre": "…", "parties": [1, 2, 3]}]}`

/** Les lignes du cours qui ressemblent à un titre de son plan. */
export const headings = (source: string) =>
  [...new Set(source.split('\n').map((line) => line.replace(/^[#*\s]+|[*\s]+$/g, '')))]
    .filter((line) => line.length < 140 && /^(titre|sous-titre|chapitre|partie|section|leçon|lecon|séance|thème|introduction|(première|deuxième|seconde|troisième) partie)(?![\p{L}])/iu.test(line))

/** Le chapitre de chaque partie qui n'en a pas encore. */
export async function sortSections(sections: Section[], plan: string[], course: string): Promise<Map<string, string>> {
  const parts = sections.map((section, index) => `${index + 1}. ${section.title}${section.chapter ? ` [${section.chapter}]` : ''}`).join('\n')
  const titles = plan.length ? `\n\nTitres relevés dans ses documents :\n${plan.slice(0, 200).join('\n')}` : ''
  const answer = await askJson({ system: CHAPTERS, user: `Matière : ${course}\n\nParties à réciter :\n${parts}${titles}`, effort: 'low' })
  const chapters = sections.map((section) => section.chapter)
  for (const item of list(answer.chapitres)) {
    const title = text(item.titre, 120)
    for (const number of Array.isArray(item.parties) ? item.parties : [])
      if (title && Number(number) >= 1 && Number(number) <= sections.length) chapters[Number(number) - 1] ??= title
  }
  // Une partie oubliée par l'IA suit sa voisine.
  const first = chapters.find(Boolean)
  chapters.forEach((chapter, index) => (chapters[index] = chapter ?? chapters[index - 1] ?? first ?? null))
  return new Map(sections.flatMap((section, index) => (!section.chapter && chapters[index] ? [[section.id, chapters[index]] as const] : [])))
}

const GRADE = `Tu écoutes une étudiante en Licence 1 de droit (Abidjan, Côte d'Ivoire) réciter son cours de mémoire, à voix haute.
On te donne les points attendus, tirés de SON cours, et la transcription automatique de ce qu'elle a dit.

Pour chaque point, choisis un verdict :
- "acquis" : l'idée y est, même avec d'autres mots, dans un autre ordre ou avec des hésitations.
- "incomplet" : elle en a dit une partie, il manque un élément important.
- "faux" : elle a dit quelque chose qui contredit le cours.
- "oublie" : elle n'en a pas parlé.
- "a_verifier" : la transcription est trop confuse pour trancher honnêtement.

Règles :
- La seule référence est le cours fourni. Ne corrige jamais d'après le droit français ni d'après tes connaissances.
- La transcription se trompe sur les termes juridiques, le latin, les noms et les chiffres. Si un mot ressemble à l'oreille au bon terme, considère qu'elle l'a bien dit. En cas de doute réel : "a_verifier", jamais "faux".
- Juge le fond, pas le style ni la grammaire.
- "preuve" : ses mots, recopiés à l'identique de la transcription (3 à 25 mots). Vide si "oublie".
- "manque" : pour tout sauf "acquis", une ou deux phrases qui lui disent, en la tutoyant, sur quoi retravailler : l'élément absent ou l'idée inexacte. Elle va réessayer juste après, donc ne donne pas la réponse et ne cite pas l'attendu. Vide si "acquis".
- Écris simplement, sans la féliciter ni la gronder, sans tiret long.

Réponds en JSON, avec un résultat par point et les mêmes numéros :
{"resultats": [{"numero": 1, "verdict": "acquis", "preuve": "…", "manque": ""}]}`

export interface Grade {
  pointId: string
  verdict: Verdict
  evidence: string
  missing: string
}

export async function gradeRecitation(points: Point[], transcript: string, course: string): Promise<Grade[]> {
  const expected = points.map((point, index) => `${index + 1}. ${point.title}\nQuestion : ${point.question}\nAttendu : ${point.expected}`).join('\n\n')
  const answer = await askJson({
    system: GRADE,
    user: `Matière : ${course}\n\nPoints attendus :\n${expected}\n\nTranscription de sa récitation :\n"""\n${transcript}\n"""`,
    effort: points.length > 1 ? 'high' : 'low',
  })
  const byNumber = new Map(list(answer.resultats).map((item) => [Number(item.numero), item]))
  return points.map((point, index) => checkGrade(point.id, byNumber.get(index + 1), transcript))
}

/** Un verdict positif doit s'appuyer sur ses vrais mots. Sinon, on ne tranche pas à sa place. */
export function checkGrade(pointId: string, item: Record<string, unknown> | undefined, transcript: string): Grade {
  const verdict = VERDICTS.find((value) => value === item?.verdict) ?? 'a_verifier'
  const quote = text(item?.preuve, 600)
  const missing = text(item?.manque, 800)
  if (verdict === 'oublie') return { pointId, verdict, evidence: '', missing }
  const found = locate(transcript, quote)
  const evidence = found ? transcript.slice(found.start, found.end) : ''
  const trusted = !!found || overlap(transcript, quote) >= 0.6
  return { pointId, verdict: trusted ? verdict : 'a_verifier', evidence, missing }
}
