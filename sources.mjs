import { WebSocketServer } from 'ws'
import { once } from 'node:events'
import { extname } from 'node:path'
import { inspect } from './media.mjs'

// Each selected File stays in the host tab. Only FFmpeg on loopback gets a
// temporary, seekable URL. Read at most one block ahead per HTTP request.
const block = 512 * 1024
export function attachSources(server, base) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: block + 4 })
  const sources = new Map()
  const origin = new URL(base)
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/source' || req.headers.host !== origin.host || req.headers.origin !== origin.origin) {
      return socket.destroy()
    }
    sockets.handleUpgrade(req, socket, head, connect)
  })

  function connect(ws) {
    const pending = new Map()
    let sequence = 0, source
    function read(start, length) {
      return new Promise((resolve, reject) => {
        if (ws.readyState !== ws.OPEN) return reject(Error('File closed'))
        const id = ++sequence
        const timeout = setTimeout(() => ws.terminate(), 30000)
        pending.set(id, { resolve, reject, length, timeout })
        ws.send(JSON.stringify({ id, start, length }))
      })
    }
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      if (source) sources.delete(source.key)
      for (const job of pending.values()) {
        clearTimeout(job.timeout)
        job.reject(Error('File closed'))
      }
    })
    ws.on('message', async (data, binary) => {
      if (binary) {
        if (data.length < 4) return ws.terminate()
        const id = data.readUInt32BE()
        const job = pending.get(id)
        if (!job || data.length !== job.length + 4) return ws.terminate()
        clearTimeout(job.timeout)
        pending.delete(id)
        job.resolve(data.subarray(4))
        return
      }
      if (source || data.length > 4096) return ws.terminate()
      try {
        const { name, size } = JSON.parse(data)
        const ext = extname(name).toLowerCase()
        if (!Number.isSafeInteger(size) || size <= 0 ||
            !/^\.(mp4|mkv|mov|avi|m4v|webm|ass|ssa)$/.test(ext)) return ws.close(1008)
        const key = crypto.randomUUID() + ext
        const file = `${base}media/${key}`
        const subtitles = ext === '.ass' || ext === '.ssa'
        source = { key, file, size, read, subtitles }
        sources.set(key, source)
        if (!subtitles) source.info = { ...await inspect(file), title: name }
        ws.send(JSON.stringify({ key, info: source.info }))
      } catch {
        ws.close(1011)
      }
    })
  }

  async function serve(req, res) {
    const source = sources.get(req.url.slice('/media/'.length))
    if (!source || req.headers.origin || req.headers['sec-fetch-site']) return res.writeHead(404).end()
    const { size, read } = source
    const range = req.headers.range
    const match = range?.match(/^bytes=(\d+)-(\d*)$/)
    const start = Number(match?.[1] || 0)
    const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1
    if ((range && !match) || start > end) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
    res.writeHead(range ? 206 : 200, {
      'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    })
    const cancel = new AbortController()
    res.once('close', () => cancel.abort())
    try {
      for (let offset = start; offset <= end && !res.destroyed; offset += block) {
        const chunk = await read(offset, Math.min(block, end - offset + 1))
        if (res.destroyed) return
        if (!res.write(chunk)) await once(res, 'drain', { signal: cancel.signal })
      }
      res.end()
    } catch { res.destroy() }
  }

  function movie({ video, external }) {
    const source = sources.get(video)
    const sub = sources.get(external)
    if (!source?.info || (external && !sub?.subtitles)) throw Error('Файл закрыт.')
    return { file: source.file, info: source.info, external: sub?.file }
  }

  function close() {
    for (const ws of sockets.clients) ws.terminate()
    sockets.close()
  }
  return { serve, movie, close }
}
