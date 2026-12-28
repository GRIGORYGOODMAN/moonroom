import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assets } from './build.mjs'
import { inspect, chooseFile, transcode } from './media.mjs'

const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2' }
const listen = (server, port = 0) => new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/`))
})

async function page(req, res, host = false) {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html'
  if (req.method !== 'GET' || !Object.hasOwn(assets, name)) return res.writeHead(404).end()
  let content = await readFile(new URL(assets[name], import.meta.url))
  if (host && name === 'index.html') content = content.toString().replace('<html ', '<html data-host ')
  res.writeHead(200, {
    'Content-Type': types[extname(name)] || 'text/plain',
    'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer'
  }).end(content)
}

export async function launch({ pick = chooseFile, port = 0, local = false } = {}) {
  // Only this independent, static server can be exposed through a tunnel.
  const guest = createServer((req, res) => page(req, res).catch(() => res.writeHead(500).end()))
  const guestUrl = await listen(guest)
  let tunnel, publicUrl, pending, movie, encoder, picker
  async function publish() {
    if (local) return guestUrl
    const saved = await readFile(new URL('site.txt', import.meta.url), 'utf8')
      .catch(() => readFile(new URL('published.txt', import.meta.url), 'utf8').catch(() => ''))
    if (saved.trim()) {
      const url = new URL(saved.trim())
      if (url.protocol !== 'https:') throw Error('В site.txt нужен адрес HTTPS.')
      return url.href
    }
    const { Tunnel, install, bin } = await import('cloudflared')
    await install(bin, {})
    return new Promise((resolve, reject) => {
      const child = tunnel = Tunnel.quick(guestUrl, { '--protocol': 'http2' })
      const timeout = setTimeout(() => {
        child.stop()
        reject(Error('Таймаут Cloudflare'))
      }, 45000)
      child.once('url', url => { clearTimeout(timeout); resolve(url) })
      child.on('error', reject)
      child.once('exit', () => {
        clearTimeout(timeout)
        if (child === tunnel) publicUrl = null
        reject(Error('Не удалось подключиться к Cloudflare'))
      })
    })
  }
  async function api(req, res) {
    if (req.headers.host !== new URL(url).host) return res.writeHead(403).end()
    if (req.method === 'GET') return page(req, res, true)
    if (req.method !== 'POST' || req.headers.origin !== url.slice(0, -1) ||
        req.headers['x-moonroom'] !== '1') return res.writeHead(403).end()
    const reply = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    if (req.url === '/invite') {
      if (!publicUrl) {
        pending ??= publish().finally(() => { pending = null })
        publicUrl = await pending
      }
      return reply({ url: publicUrl })
    }
    if (req.url === '/video' || req.url === '/subtitles') {
      if (picker) return res.writeHead(409).end()
      const request = picker = new AbortController()
      const cancel = () => request.abort()
      res.once('close', cancel)
      try {
        const sub = req.url === '/subtitles'
        if (sub && !movie) throw Error('Сначала выберите видео.')
        const file = await pick(sub, request.signal)
        if (request.signal.aborted) return
        if (!file) return reply(null)
        if (sub) {
          movie.external = file
          return reply({ name: basename(file) })
        }
        const info = await inspect(file)
        if (request.signal.aborted) return
        movie = { file, info }
        return reply(movie.info)
      } catch (error) {
        if (!request.signal.aborted) throw error
      } finally {
        res.off('close', cancel)
        picker = null
      }
    }
    if (req.url === '/stream' && movie) {
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 2048) return res.writeHead(413).end()
      }
      const proc = transcode(movie, JSON.parse(body))
      encoder?.kill()
      encoder = proc
      res.setHeader('Content-Type', 'video/mp4')
      res.setHeader('Cache-Control', 'no-store')
      res.once('close', () => proc.kill())
      proc.stdout.pipe(res, { end: false })
      proc.stderr.on('data', data => console.error(data.toString()))
      proc.on('error', () => res.destroy())
      proc.once('close', code => {
        if (code === 0) res.end()
        else if (!res.headersSent) res.writeHead(422).end()
        else res.destroy()
      })
      return
    }
    res.writeHead(404).end()
  }
  const host = createServer((req, res) => api(req, res).catch(err => {
    console.error(err.message)
    if (!res.headersSent) res.writeHead(500).end()
    else res.destroy()
  }))
  const url = await listen(host, port)
  function close() {
    picker?.abort()
    tunnel?.stop()
    encoder?.kill()
    for (const server of [host, guest]) {
      server.close()
      server.closeAllConnections()
    }
  }
  return { url, guestUrl, close }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const { url, close } = await launch({ local: process.argv.includes('--local') })
  console.log(`Лунный зал: ${url}\nОставьте это окно открытым на время просмотра. Ctrl+C — выход.`)
  if (process.argv.includes('--open')) spawn('explorer.exe', [url])
  process.once('SIGINT', close)
}
