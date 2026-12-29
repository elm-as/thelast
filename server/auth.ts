import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { config } from './config.ts'

const COOKIE = 'thelast_session'
const YEAR = 60 * 60 * 24 * 365
const MAX_FAILURES = 8
const WINDOW_MS = 10 * 60 * 1000

// Changer le code d'accès invalide toutes les sessions ouvertes.
const sign = (expires: string) =>
  createHmac('sha256', config.sessionSecret).update(`${expires}:${config.accessCode}`).digest('base64url')

const digest = (value: string) => createHash('sha256').update(value).digest()
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))

// Compteur global : une seule utilisatrice, donc inutile de se fier à une adresse IP falsifiable.
let failures: number[] = []

export function tooManyFailures() {
  failures = failures.filter((time) => Date.now() - time < WINDOW_MS)
  return failures.length >= MAX_FAILURES
}

export function checkCode(code: string) {
  const ok = same(code.trim().toLowerCase(), config.accessCode.toLowerCase())
  if (ok) failures = []
  else failures.push(Date.now())
  return ok
}

export function openSession(c: Context) {
  const expires = String(Date.now() + YEAR * 1000)
  setCookie(c, COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    secure: config.production,
    sameSite: 'Lax',
    path: '/',
    maxAge: YEAR,
  })
}

export const closeSession = (c: Context) => deleteCookie(c, COOKIE, { path: '/' })

export function hasSession(c: Context) {
  const [expires, signature] = (getCookie(c, COOKIE) ?? '').split('.')
  return !!expires && !!signature && same(signature, sign(expires)) && Number(expires) > Date.now()
}

export const requireSession: MiddlewareHandler = async (c, next) => {
  if (!hasSession(c)) return c.json({ error: 'Entre ton code pour continuer.' }, 401)
  await next()
}
