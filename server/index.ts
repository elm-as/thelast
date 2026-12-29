import { existsSync, readFileSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { app } from './app.ts'
import { config } from './config.ts'
import { resumeWork } from './reader.ts'

if (existsSync('./dist/index.html')) {
  const page = readFileSync('./dist/index.html', 'utf8')
  app.use('/assets/*', async (c, next) => {
    await next()
    if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable')
  })
  app.get('/', (c) => c.html(page, 200, { 'Cache-Control': 'no-cache' }))
  app.use('/*', serveStatic({ root: './dist' }))
  app.get('/assets/*', (c) => c.notFound())
  app.get('/*', (c) => c.html(page, 200, { 'Cache-Control': 'no-cache' }))
}

serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, ({ port }) => {
  resumeWork()
  console.log(`TheLast écoute sur http://localhost:${port}`)
})
