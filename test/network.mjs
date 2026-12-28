import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { PeerServer } from 'peer'
import { chromium } from 'playwright'
import { ffmpeg } from '../media.mjs'
import { launch } from '../server.mjs'
import { fixture } from './fixture.mjs'

// Model a 3 Mbit/s ordered upload, including a two-second interruption.
// The real RTC channel still carries every message to the guest.
function limitUpload() {
  const proto = RTCDataChannel.prototype
  const send = proto.send
  const buffered = Object.getOwnPropertyDescriptor(proto, 'bufferedAmount').get
  const queue = []
  let queued = 0, next = 0
  window.interrupt = () => { next = Math.max(performance.now(), next) + 2000 }
  Object.defineProperty(proto, 'bufferedAmount', {
    get() { return buffered.call(this) + queued }
  })
  function flush() {
    while (queue.length) {
      const { at, channel, data, bytes } = queue[0]
      const delay = at - performance.now()
      if (delay > 0) return setTimeout(flush, Math.ceil(delay))
      queue.shift()
      queued -= bytes
      if (channel.readyState !== 'open') continue
      send.call(channel, data)
      if (queued <= channel.bufferedAmountLowThreshold) channel.dispatchEvent(new Event('bufferedamountlow'))
    }
  }
  proto.send = function (data) {
    const bytes = data.byteLength ?? data.length
    queued += bytes
    next = Math.max(next, performance.now()) + bytes * 8 / 3000
    queue.push({ channel: this, at: next, bytes, data })
    if (queue.length === 1) flush()
  }
}

const files = fixture()
const server = await launch({ local: true })
const signal = await new Promise(resolve => PeerServer({ host: '127.0.0.1', port: 0 }, resolve))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
const pages = []
async function open(url) {
  const page = await browser.newPage()
  pages.push(page)
  page.on('pageerror', e => console.error(e))
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  await page.goto(url)
  await page.evaluate(port => {
    window.Peer = class extends window.Peer {
      constructor(id) { super(id, { host: '127.0.0.1', port, secure: false, config: { iceServers: [] } }) }
    }
    const v = document.querySelector('video')
    window.pauses = 0
    window.seeks = 0
    v.addEventListener('pause', () => { if (v.currentTime > .1) window.pauses++ })
    v.addEventListener('seeking', () => window.seeks++)
  }, signal.address().port)
  return page
}
try {
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=36',
    '-f', 'lavfi', '-i', 'anullsrc=d=36', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', files.mp4])
  const host = await open(server.url)
  await host.evaluate(limitUpload)
  await host.setInputFiles('#videoFile', files.mp4)
  await host.waitForFunction(() => document.querySelector('video').readyState >= 2)
  await host.click('#invite')
  await host.waitForSelector('#address')
  const guest = await open(await host.inputValue('#address'))
  await guest.click('#open')
  await guest.waitForFunction(() => document.querySelector('video').readyState >= 2)
  const rate = await host.evaluate(() => current.kbps)
  assert.ok(rate > 600 && rate < 2300, `Unexpected rate ${rate}`)
  await host.click('#play')
  await guest.waitForFunction(() => document.querySelector('video').currentTime >= 3)
  await host.evaluate(() => window.interrupt())
  await guest.waitForFunction(() => document.querySelector('video').currentTime >= 12)
  const stats = await Promise.all([host, guest].map(page => page.evaluate(() => ({
    pauses, seeks, time: document.querySelector('video').currentTime,
    buffer: document.querySelector('#bufferStats').textContent
  }))))
  console.log(stats)
  for (const { pauses, seeks } of stats) {
    assert.equal(pauses, 0)
    assert.equal(seeks, 0)
  }
  assert.ok(Math.abs(stats[0].time - stats[1].time) < .6)
  await host.selectOption('#bitrate', '1500')
  await guest.waitForFunction(() => current.kbps === 1500 && document.querySelector('video').currentTime > .5, null, { timeout: 16000 })
  assert.ok(await guest.evaluate(() => current.start >= 11))
  console.log('OK: constrained upload, 2 s interruption, manual bitrate switch')
} catch (error) {
  for (const p of pages) console.error(await p.evaluate(() => ({
    stats: document.querySelector('#bufferStats').textContent, msg: document.querySelector('#notice').textContent,
    current: { start: current?.start, failed: current?.failed, ready: current?.ready, kbps: current?.kbps },
    buffered: ahead(), time: video.currentTime, wanted, running, guestReady, count: document.querySelector('#count').textContent
  })))
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  server.close()
  signal.close()
  files.cleanup()
  process.exit(process.exitCode ?? 0)
}
