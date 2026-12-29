import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'

const env = process.env
const production = env.NODE_ENV === 'production'
const accessCode = env.ACCESS_CODE?.trim() ?? ''
const sessionSecret = env.SESSION_SECRET?.trim() ?? ''

if (production && (accessCode.length < 8 || sessionSecret.length < 32)) {
  console.error('ACCESS_CODE (8 caractères min.) et SESSION_SECRET (32 min.) sont obligatoires en ligne.')
  process.exit(1)
}

export const config = {
  production,
  port: Number(env.PORT ?? 8787),
  dataDir: resolve(env.DATA_DIR ?? './data'),
  accessCode: accessCode || 'revision',
  sessionSecret: sessionSecret || randomBytes(32).toString('hex'),
  deepseekKey: env.DEEPSEEK_API_KEY?.trim() ?? '',
  deepseekUrl: (env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, ''),
  dailyAudioMinutes: Number(env.DAILY_AUDIO_MINUTES ?? 480),
  dailyAiCalls: Number(env.DAILY_AI_CALLS ?? 600),
  retryMs: Number(env.RETRY_MS ?? 1000),
}

if (!accessCode) console.warn('ACCESS_CODE absent : le code de développement est « revision ».')
