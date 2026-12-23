import { mkdir, copyFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export const assets = {
  'index.html': 'web/index.html',
  'style.css': 'web/style.css',
  'app.js': 'web/app.js',
  'night.js': 'web/night.js',
  'peerjs.min.js': 'node_modules/peerjs/dist/peerjs.min.js',
  'peerjs-license.txt': 'node_modules/peerjs/LICENSE',
  'manrope-license.txt': 'node_modules/@fontsource-variable/manrope/LICENSE',
  'latin.woff2': 'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  'cyrillic.woff2': 'node_modules/@fontsource-variable/manrope/files/manrope-cyrillic-wght-normal.woff2'
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  await rm('dist', { recursive: true, force: true })
  await mkdir('dist')
  for (const [name, source] of Object.entries(assets)) await copyFile(source, `dist/${name}`)
}
