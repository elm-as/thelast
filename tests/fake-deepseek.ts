import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const COURSE = `Chapitre 1. La personnalité juridique
La personnalité juridique est l'aptitude à être titulaire de droits et de devoirs.
Elle s'acquiert à la naissance, à condition que l'enfant naisse vivant et viable.
L'enfant conçu est réputé né chaque fois qu'il y va de son intérêt.
Chapitre 2. La fin de la personnalité
L'absence est l'état d'une personne dont on ignore si elle est encore en vie.
La disparition suppose des circonstances de nature à mettre sa vie en danger.`

const point = (titre: string, question: string, attendu: string, indice: string, extrait: string, essentiel = true) => ({ titre, question, attendu, indice, essentiel, extrait })

const SECTIONS = {
  parties: [
    { titre: 'L’acquisition de la personnalité juridique', points: [
      point('Définition de la personnalité juridique', 'Qu’est-ce que la personnalité juridique ?', 'C’est l’aptitude à être titulaire de droits et de devoirs.', 'Pense à ce que la personne peut avoir et à ce qu’elle doit.', 'l’aptitude à être titulaire de droits et de devoirs'),
      point('Conditions d’acquisition', 'À quelles conditions la personnalité s’acquiert-elle ?', 'Elle s’acquiert à la naissance, si l’enfant naît vivant et viable.', 'Deux adjectifs, à la naissance.', 'à condition que l’enfant naisse vivant et viable'),
      point('L’enfant conçu', 'Quel est le statut de l’enfant conçu ?', 'Il est réputé né chaque fois qu’il y va de son intérêt.', 'Une fiction, dans un seul sens.', 'réputé né chaque fois qu’il y va de son intérêt', false),
      point('Point inventé', 'D’où sort cette règle ?', 'De nulle part.', 'Aucun.', 'le mineur émancipé peut ester en justice devant la Cour suprême'),
    ] },
    { titre: 'La fin de la personnalité', points: [
      point('L’absence', 'Qu’est-ce que l’absence ?', 'L’état d’une personne dont on ignore si elle est encore en vie.', 'On ne sait pas.', 'dont on ignore si elle est encore en vie'),
      point('La disparition', 'En quoi la disparition diffère-t-elle de l’absence ?', 'Elle suppose des circonstances de nature à mettre la vie en danger.', 'Regarde les circonstances.', 'des circonstances de nature à mettre sa vie en danger'),
    ] },
  ],
}

export const RECITATION = 'Alors la personnalité juridique c’est l’aptitude à être titulaire de droits et de devoirs. Elle s’acquiert à la naissance quand l’enfant naît vivant. Voilà.'

const GRADES = [
  { verdict: 'acquis', preuve: 'l’aptitude à être titulaire de droits et de devoirs', manque: '' },
  { verdict: 'incomplet', preuve: 'quand l’enfant naît vivant', manque: 'Il manque la seconde condition : l’enfant doit aussi être viable.' },
  { verdict: 'oublie', preuve: '', manque: 'Tu n’as pas parlé de l’enfant conçu.' },
]

export interface Fake {
  url: string
  /** Chaque appel reçu : chemin et taille. */
  calls: string[]
  /** Fait échouer les prochains appels avec ce statut. */
  failNext: (status: number, times: number) => void
  speech: string
  close: () => void
}

export async function startFake(port = 0, delayMs = 0): Promise<Fake> {
  let failures: number[] = []
  const answer = (path: string, body: string): object => {
    if (path === '/v1/tools/asr') {
      if (!body.includes('WAVEfmt')) return { error: { message: 'bad audio' } }
      return { request_id: 'x', text: fake.speech, duration_ms: 20_000 }
    }
    if (path === '/v1/tools/ocr')
      return { object: 'ocr.result', pages: COURSE.split('Chapitre 2').map((text, index) => ({ index, text: `<｜ref｜>${index ? 'Chapitre 2' : ''}${text}<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>`, finish_reason: 'stop' })) }
    const { messages } = JSON.parse(body) as { messages: { content: string }[] }
    const [system, user] = [messages[0]!.content, messages[1]!.content]
    let content: unknown = COURSE
    if (system.startsWith('Tu prépares')) {
      const known = user.split('Extrait du cours')[0]!
      content = { parties: SECTIONS.parties.map((part) => ({ ...part, points: part.points.filter(({ titre }) => !known.includes(`- ${titre}\n`)) })) }
    }
    // Une vraie correction, et une autre sans citation retrouvée, qui doit être écartée.
    if (system.startsWith('Une étudiante')) {
      const number = (title: string) => Number(user.match(new RegExp(`^(\\d+)\\. ${title}`, 'm'))?.[1])
      const viable = user.match(/naisse (vivant[^.]*)\./g)?.at(-1)?.slice(7, -1)
      content = { corrections: [
        { numero: number('Conditions d’acquisition'), titre: 'Conditions d’acquisition', question: 'À quelles conditions la personnalité s’acquiert-elle ?', attendu: `Elle s’acquiert à la naissance, si l’enfant naît ${viable}.`, indice: 'À la naissance.', extrait: `à condition que l’enfant naisse ${viable}` },
        { numero: number('L’absence'), titre: 'L’absence', question: 'Quoi ?', attendu: 'Autre chose.', indice: '', extrait: 'une citation qui ne vient de nulle part dans ce document' },
      ] }
    }
    // La dernière partie est oubliée exprès.
    if (system.startsWith('Tu ranges')) {
      const numbers = [...user.matchAll(/^(\d+)\. /gm)].map((match) => Number(match[1]))
      content = { chapitres: [
        { titre: 'Titre 1 : Les personnes physiques', parties: numbers.slice(0, 5) },
        { titre: 'Titre 2 : Les personnes morales', parties: numbers.slice(4, -1) },
      ] }
    }
    if (system.startsWith('Tu écoutes')) {
      const count = user.match(/^\d+\. /gm)!.length
      content = count === 1
        ? { resultats: [{ numero: 1, verdict: 'acquis', preuve: fake.speech.split(' ').slice(0, 6).join(' '), manque: '' }] }
        : { resultats: GRADES.slice(0, count).map((grade, index) => ({ numero: index + 1, ...grade })) }
    }
    return { choices: [{ finish_reason: 'stop', message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }
  }
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      const path = request.url!
      const body = Buffer.concat(parts)
      fake.calls.push(`${path} ${body.length}`)
      setTimeout(() => {
        response.setHeader('Content-Type', 'application/json')
        const status = failures.shift()
        if (status) response.writeHead(status).end('{"error":{"message":"en panne"}}')
        else response.end('\n\n' + JSON.stringify(answer(path, body.toString('latin1').includes('WAVEfmt') ? 'WAVEfmt' : body.toString())))
      }, delayMs)
    })
  })
  const fake: Fake = {
    url: '', calls: [], speech: RECITATION, close: () => server.close(),
    failNext: (status, times) => (failures = Array<number>(times).fill(status)),
  }
  await new Promise<void>((resolve) => server.listen(port, resolve))
  fake.url = `http://localhost:${(server.address() as AddressInfo).port}`
  return fake
}
