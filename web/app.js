const $ = selector => document.querySelector(selector)
const host = document.documentElement.hasAttribute('data-host')
const video = $('video')
const stage = $('#stage')
const seek = $('#seek')
const modal = $('#modal')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const clamp = (x, max) => Math.max(0, Math.min(x, max))
const mime = (profile, audio) => `video/mp4; codecs="avc1.${profile}${audio ? ',mp4a.40.2' : ''}"`
const supported = window.MediaSource?.isTypeSupported(mime('4D401F', true))
let movie, current, peer, link, secret, videoSource, subSource, opening = false
let wanted = false, running = false, dragging = false, behind = true
let toast, idle, guestReady = false, invitation, pendingJoin, lastPacket
const position = () => (current?.start ?? 0) + video.currentTime
const time = value => {
  const secs = Math.floor(value)
  const parts = [Math.floor(secs / 60) % 60, secs % 60]
  if (secs >= 3600) parts.unshift(Math.floor(secs / 3600))
  return parts.map(n => String(n).padStart(2, '0')).join(':')
}

function message(text, duration = 5000) {
  clearTimeout(toast)
  $('#notice').textContent = text
  $('#notice').hidden = !text
  if (duration) toast = setTimeout(() => { $('#notice').hidden = true }, duration)
}

async function post(route) {
  const response = await fetch(route, {
    method: 'POST', headers: { 'X-Moonroom': '1' }
  })
  if (!response.ok) throw Error(route)
  return response.json()
}

function send(type, payload = {}) {
  if (link?.open) link.send(JSON.stringify({ type, ...payload }))
}

function setPlayback(play) {
  running = play
  if (!play) {
    video.pause()
    stage.classList.remove('idle')
  } else if (video.paused && !video.ended && current?.ready && !current.playing) {
    const stream = current
    stream.playing = video.play().catch(async error => {
      if (current !== stream || !running || error.name !== 'NotAllowedError') return
      video.muted = true
      await video.play()
      message('Нажмите на динамик, чтобы включить звук.', 8000)
    }).catch(() => {}).finally(() => { stream.playing = null })
  }
  $('#play use').setAttribute('href', wanted ? '#pause' : '#triangle')
  $('#play').ariaLabel = wanted ? 'Пауза' : 'Воспроизвести'
}

// Use one ordered channel for resets, fragmented MP4 bytes and control messages.
// Each new seek creates a fresh MediaSource, so old packets cannot enter its buffer.
function reset({ start, duration, audio, id, title }) {
  current?.abort?.abort()
  if (current) URL.revokeObjectURL(current.url)
  guestReady = false
  setPlayback(false)
  const media = new MediaSource()
  const stream = current = {
    media, id, start, duration, audio, chunks: [], url: URL.createObjectURL(media), ready: false
  }
  video.src = stream.url
  video.playbackRate = 1
  stage.classList.add('loaded')
  $('#fileBar').hidden = false
  $('#filename').textContent = title
  video.onloadedmetadata = () => {
    $('#filename').textContent = `${video.videoWidth}×${video.videoHeight} · ${title}`
  }
  $('#total').textContent = time(duration)
  $('#time').textContent = time(start)
  seek.max = duration
  seek.disabled = $('#play').disabled = false
  message('Подготовка видео…', 0)
  media.addEventListener('sourceopen', append, { once: true })
  return stream
}

function fail() {
  if (!current || current.failed) return
  current.failed = true
  current.abort?.abort()
  wanted = false
  setPlayback(false)
  if (host) send('error')
  message(host ? 'Не удалось прочитать видео. Попробуйте другую дорожку или отключите субтитры.'
    : 'Ошибка воспроизведения. Переподключитесь или попросите сменить дорожку.', 0)
}

// Read the actual H.264 profile, compatibility flags and level from FFmpeg's
// MP4 initialization segment. The avcC record can span multiple RTC packets.
function streamProfile(s) {
  const header = new Uint8Array(4096)
  let length = 0
  for (const chunk of s.chunks) {
    const bytes = new Uint8Array(chunk.buffer ?? chunk, chunk.byteOffset ?? 0,
      Math.min(chunk.byteLength, header.length - length))
    header.set(bytes, length)
    length += bytes.length
    if (length === header.length) break
  }
  const i = String.fromCharCode(...header.subarray(0, length)).indexOf('avcC\x01')
  if (i >= 0 && i + 8 <= length) {
    return Array.from(header.subarray(i + 5, i + 8), b => b.toString(16).padStart(2, '0')).join('')
  }
  if (length === header.length || s.done) throw Error('Missing avcC')
}

function append() {
  const s = current
  if (!s || s.failed || s.buffer?.updating || s.media.readyState !== 'open') return
  try {
    if (!s.buffer) {
      const profile = streamProfile(s)
      if (!profile) return
      s.buffer = s.media.addSourceBuffer(mime(profile, s.audio))
      s.buffer.onupdateend = append
      s.buffer.onerror = fail
    }
    const ranges = s.buffer.buffered
    if (ranges.length && video.currentTime - ranges.start(0) > 8) {
      s.buffer.remove(0, video.currentTime - 3)
    } else if (s.chunks.length) {
      s.buffer.appendBuffer(s.chunks.shift())
    } else if (s.done) s.media.endOfStream()
  } catch { fail() }
}

function ahead() {
  const ranges = video.buffered
  return ranges.length ? ranges.end(ranges.length - 1) - video.currentTime : 0
}

async function startStream(at = 0) {
  if (!movie) return
  const start = clamp(at, Math.max(0, movie.duration - .25))
  const meta = { start, duration: movie.duration, id: crypto.randomUUID(),
    title: movie.title, audio: !!movie.audio.length }
  const s = reset(meta)
  send('reset', meta)
  const sub = $('#subs').value
  s.abort = new AbortController()
  try {
    const response = await fetch('/stream', {
      method: 'POST', signal: s.abort.signal, headers: { 'X-Moonroom': '1' },
      body: JSON.stringify({ video: videoSource.key, external: subSource?.key,
        start, audio: Number($('#audio').value), sub: /^\d+$/.test(sub) ? +sub : sub })
    })
    if (!response.ok) throw Error('FFmpeg')
    const reader = response.body.getReader()
    while (current === s && !s.failed) {
      // Stop reading FFmpeg while paused or while the network is catching up.
      if (ahead() > 6 || (s.buffer && s.chunks.length > 30) || link?.dataChannel?.bufferedAmount > 512 * 1024) {
        await sleep(15)
        continue
      }
      const { value, done } = await reader.read()
      if (current !== s) return
      if (done) {
        s.done = true
        send('end')
        append()
        return
      }
      s.chunks.push(value)
      append()
      if (link?.open) {
        for (let i = 0; i < value.length; i += 16384) link.send(value.subarray(i, i + 16384))
      }
    }
  } catch { if (current === s) fail() }
}

function sync() {
  if (!current || current.failed) return
  const ready = video.readyState >= 2 && (ahead() > (behind ? 1.25 : .22) ||
    current.media.readyState === 'ended')
  behind = !ready
  if (ready && !current.ready) {
    message('')
    current.ready = true
  }
  if (!host) {
    send('ready', { id: current.id, ready })
    return
  }
  if (video.ended) wanted = false
  const play = wanted && ready && (!link || guestReady)
  setPlayback(play)
  send('state', { id: current.id, play, wanted, t: video.currentTime })
  if (wanted && !play && current.ready) message(ready ? 'Ждём второго зрителя…' : 'Буферизация…', 450)
}
setInterval(sync, 250)
setInterval(() => {
  if (!link) return
  if (Date.now() - lastPacket > 12000) link.close()
  else send('ping')
}, 2000)

function control(action, at) {
  if (!current) return
  if (!host) return send('control', { action, at })
  if (action === 'seek' && Number.isFinite(at)) startStream(at)
  if (action === 'toggle') {
    wanted = !wanted
    if (video.ended || current.failed) startStream(video.ended ? 0 : current.start)
    sync()
  }
}

function receive(packet) {
  lastPacket = Date.now()
  if (packet instanceof ArrayBuffer) {
    if (!host && current && !current.failed) {
      current.chunks.push(packet)
      append()
    }
    return
  }
  let m
  try { m = JSON.parse(packet) } catch { return }
  if (!m?.type) return
  if (m.type === 'leave') return link?.close()
  if (host) {
    if (m.type === 'ready' && current?.id === m.id) guestReady = m.ready
    if (m.type === 'control') control(m.action, m.at)
    return
  }
  if (m.type === 'reset') reset(m)
  if (m.type === 'error') fail()
  if (m.type === 'end' && current) { current.done = true; append() }
  if (m.type === 'state' && current?.id === m.id) {
    wanted = m.wanted
    const delta = m.t - video.currentTime
    if (current.ready && (Math.abs(delta) > .65 || (!m.play && Math.abs(delta) > .12))) {
      if (video.buffered.length && m.t <= video.buffered.end(video.buffered.length - 1)) video.currentTime = m.t
    }
    video.playbackRate = m.play && Math.abs(delta) > .14 ? (delta > 0 ? 1.04 : .96) : 1
    setPlayback(m.play)
  }
}

// Only the host opens local files. Respond to FFmpeg's byte-range reads from
// the original File object without copying the entire movie to disk or memory.
function openSource(file) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${location.host}/source`)
    const source = { socket }
    socket.onopen = () => socket.send(JSON.stringify({ name: file.name, size: file.size }))
    socket.onclose = e => {
      reject(Error(e.code === 1011 ? 'format' : 'connection'))
      if (source === videoSource || source === subSource) {
        message('Потеряна связь с файлом. Откройте его заново.', 8000)
      }
    }
    socket.onmessage = ({ data }) => {
      const request = JSON.parse(data)
      if (request.key) {
        Object.assign(source, request)
        resolve(source)
        return
      }
      const header = new DataView(new ArrayBuffer(4))
      header.setUint32(0, request.id)
      socket.send(new Blob([header, file.slice(request.start, request.start + request.length)]))
    }
  })
}

async function choose(files) {
  if (opening || !files.length) return
  const [videoFile, extraVideo] = files.filter(f => /\.(mp4|mkv|webm|mov|avi|m4v)$/i.test(f.name))
  const [subFile, extraSub] = files.filter(f => /\.(ass|ssa)$/i.test(f.name))
  if (extraVideo || extraSub || files.length !== Number(!!videoFile) + Number(!!subFile)) {
    return message('Выберите одно видео и, если нужно, один файл ASS или SSA.')
  }
  if (!movie && !videoFile) return message('Сначала откройте видео или перетащите его вместе с ASS.')
  if (files.some(f => !f.size)) return message('Выбран пустой файл.')
  opening = true
  $('#open').disabled = $('#change').disabled = $('#add').disabled = true
  let nextVideo, nextSub
  try {
    message('Открываем файл…', 0)
    if (videoFile) nextVideo = await openSource(videoFile)
    if (subFile) nextSub = await openSource(subFile)
    const at = videoFile ? 0 : position()
    if (nextVideo) {
      wanted = false
      videoSource?.socket.close()
      videoSource = nextVideo
      movie = nextVideo.info
      const options = tracks => tracks.map(t => new Option(`${t.title} · ${t.codec.toUpperCase()}`, t.index))
      $('#audio').replaceChildren(...(movie.audio.length ? options(movie.audio) : [new Option('Без звука')]))
      $('#audio').disabled = movie.audio.length < 2
      $('#subs').replaceChildren(new Option('Без субтитров', 'off'), ...options(movie.subs))
      $('#subs').selectedIndex = movie.subs.length ? 1 : 0
      $('#subs').disabled = false
    }
    subSource?.socket.close()
    subSource = nextSub
    if (nextSub) {
      $('#subs option[value="external"]')?.remove()
      $('#subs').add(new Option(subFile.name, 'external'))
      $('#subs').value = 'external'
    }
    message('')
    startStream(at)
  } catch (error) {
    nextVideo?.socket.close()
    nextSub?.socket.close()
    message(error.message === 'format' ? 'Не удалось прочитать видео. Проверьте формат файла.'
      : 'Нет связи с плеером. Запустите start.bat и используйте новую вкладку.', 10000)
  } finally {
    opening = false
    $('#open').disabled = $('#change').disabled = false
    $('#add').disabled = !movie
  }
}

// The room key travels in the URL fragment and is verified inside the RTC channel.
// The signalling service receives only a random peer ID.
function connectPeer() {
  const p = new Peer(crypto.randomUUID(), {
    config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] }
  })
  p.on('connection', conn => {
    if (!host || link) return conn.close()
    const deadline = setTimeout(() => conn.close(), 12000)
    conn.once('data', token => {
      clearTimeout(deadline)
      if (token !== secret || link) return conn.close()
      connected(conn)
      send('joined')
      if (movie) startStream(video.ended ? 0 : position())
    })
  })
  p.on('disconnected', () => {
    if (p === peer && !p.destroyed) setTimeout(() => {
      if (!p.destroyed && p.disconnected) p.reconnect()
    }, 2500)
  })
  p.on('error', () => {
    if (!host && !link && p === peer) joinFailed()
  })
  return p
}

function connected(conn) {
  link = conn
  lastPacket = Date.now()
  clearTimeout(pendingJoin)
  $('#count').textContent = '2 из 2'
  if (host) {
    modal.close()
    message('Зритель подключился')
  } else {
    $('#lead').textContent = 'Вы в зале. Ждём, пока ведущий выберет фильм.'
    $('#open').hidden = true
  }
  conn.on('data', receive)
  conn.on('error', () => conn.close())
  conn.on('close', () => {
    if (conn !== link) return
    link = null
    $('#count').textContent = '1 из 2'
    wanted = false
    setPlayback(false)
    if (host) message('Зритель отключился. Просмотр приостановлен.')
    else {
      $('#play').disabled = seek.disabled = true
      message('Связь прервалась. Обновите страницу для повторного входа.', 0)
    }
  })
}

function joinFailed() {
  clearTimeout(pendingJoin)
  peer?.destroy()
  $('#open').disabled = false
  $('#open span').textContent = 'Повторить'
  $('#lead').textContent = 'Не удалось войти. Зал закрыт, занят или сеть блокирует прямую связь.'
}

function join() {
  $('#open').disabled = true
  $('#lead').textContent = 'Соединяемся с ведущим…'
  const [id, token] = location.hash.slice(1).split('.')
  const p = peer = connectPeer()
  pendingJoin = setTimeout(joinFailed, 22000)
  p.once('open', () => {
    const conn = p.connect(id, { serialization: 'raw', reliable: true })
    conn.on('error', () => { if (!link && peer === p) joinFailed() })
    conn.once('open', () => conn.send(token))
    conn.once('data', data => {
      if (data === '{"type":"joined"}') connected(conn)
    })
  })
}

function showDialog(share) {
  $('#instructions').hidden = share
  $('#share').hidden = !share
  $('#modalTitle').textContent = share ? 'Пригласить в зал' : 'Как смотреть вместе'
  modal.showModal()
}

async function invite() {
  showDialog(true)
  $('#linkBox').hidden = true
  $('#status').textContent = 'Готовим ссылку для второго зрителя…'
  try {
    if (!peer || peer.destroyed) {
      secret = crypto.randomUUID()
      peer = connectPeer()
    }
    const ready = peer.open || new Promise((resolve, reject) => {
      peer.once('open', resolve)
      peer.once('error', reject)
      setTimeout(reject, 15000)
    })
    const [{ url }] = await Promise.all([post('/invite'), ready])
    invitation = `${url}#${peer.id}.${secret}`
    $('#address').value = invitation
    $('#copy span').textContent = 'Копировать ссылку'
    $('#linkBox').hidden = false
    $('#status').textContent = 'Отправьте ссылку одному человеку. Она действует, пока открыта эта вкладка.'
  } catch {
    $('#status').textContent = 'Не удалось создать ссылку. Проверьте подключение к PeerJS и Cloudflare или настройте GitHub Pages в site.txt.'
  }
}

$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(invitation)
    $('#copy span').textContent = 'Скопировано!'
  } catch {
    $('#address').select()
    $('#copy span').textContent = 'Нажмите Ctrl+C'
  }
}
$('#address').onclick = e => e.target.select()
$('#helpBtn').onclick = () => showDialog(false)
$('#invite').onclick = invite
if (host && supported) {
  $('#open').onclick = $('#change').onclick = () => $('#videoFile').click()
  $('#add').onclick = () => $('#subFile').click()
  $('#videoFile').onchange = $('#subFile').onchange = e => {
    const files = Array.from(e.target.files)
    e.target.value = ''
    choose(files)
  }
  window.ondragover = e => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    stage.classList.add('drop')
  }
  window.ondragleave = e => { if (!e.relatedTarget) stage.classList.remove('drop') }
  window.ondrop = e => {
    e.preventDefault()
    stage.classList.remove('drop')
    choose(Array.from(e.dataTransfer.files))
  }
} else if (!host) $('#open').onclick = join
$('#subs').onchange = $('#audio').onchange = () => startStream(position())
$('#play').onclick = video.onclick = () => control('toggle')
$('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()
$('#mute').onclick = () => {
  if (!video.volume) video.volume = .8
  else video.muted = !video.muted
}
const paint = range => range.style.setProperty('--progress', `${100 * range.value / range.max}%`)
video.onvolumechange = () => {
  const silent = video.muted || !video.volume
  $('#mute use').setAttribute('href', silent ? '#silent' : '#sound')
  $('#mute').ariaLabel = silent ? 'Включить звук' : 'Выключить звук'
  $('#volume').value = video.muted ? 0 : video.volume
  paint($('#volume'))
}
$('#volume').oninput = e => {
  video.muted = false
  video.volume = Number(e.target.value)
}
video.volume = .8
seek.oninput = () => {
  dragging = true
  $('#time').textContent = time(Number(seek.value))
  paint(seek)
}
seek.onchange = () => { dragging = false; control('seek', Number(seek.value)) }
video.ontimeupdate = () => {
  if (!current || dragging) return
  seek.value = position()
  paint(seek)
  $('#time').textContent = time(Math.min(position(), current.duration))
}
function wake() {
  stage.classList.remove('idle')
  clearTimeout(idle)
  idle = setTimeout(() => {
    if (running && !dragging && !$('#controls').matches(':hover')) stage.classList.add('idle')
  }, 2700)
}
stage.onpointermove = video.onplaying = wake
document.onkeydown = e => {
  if (modal.open || e.altKey || e.ctrlKey || e.metaKey || e.target.matches('input,select') ||
      (e.code === 'Space' && e.target.matches('button:focus-visible'))) return
  if (e.code === 'Space') control('toggle')
  else if (e.code === 'KeyF') $('#full').click()
  else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') control('seek', position() + (e.code === 'ArrowLeft' ? -10 : 10))
  else return
  wake()
  e.preventDefault()
}
if (!host) {
  $('#open use').setAttribute('href', '#triangle')
  $('#open span').textContent = 'Войти в зал'
  const valid = /^#[\da-f-]{36}\.[\da-f-]{36}$/.test(location.hash)
  $('#lead').textContent = valid ? 'Вас пригласили смотреть фильм вместе.' : 'Чтобы войти, откройте ссылку от ведущего.'
  $('#open').hidden = !valid
  if (!valid && location.hostname.endsWith('.github.io')) {
    const owner = location.hostname.split('.')[0]
    const project = location.pathname.split('/')[1]
    $('#lead').textContent = 'Для входа нужна ссылка от ведущего. Чтобы создать свой зал, установите Node.js и запустите start.bat из распакованного архива.'
    $('#download').href = `https://github.com/${owner}/${project}/archive/refs/heads/main.zip`
    $('#download').hidden = false
  }
}
if (!supported) {
  $('#open').hidden = $('#invite').hidden = true
  $('#lead').textContent = 'Этот браузер не поддерживает потоковое видео H.264. Откройте страницу в Chrome или Edge на компьютере.'
}
window.addEventListener('pagehide', () => {
  videoSource?.socket.close()
  subSource?.socket.close()
  send('leave')
  current?.abort?.abort()
  peer?.destroy()
})
