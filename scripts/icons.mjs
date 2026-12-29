import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

const svg = await readFile('public/icon.svg')
await Promise.all([180, 192, 512].map((size) =>
  sharp(svg, { density: 300 }).resize(size, size).flatten({ background: '#b0132b' }).png().toFile(`public/icon-${size}.png`),
))
