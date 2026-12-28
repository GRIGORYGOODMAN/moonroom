import { PeerServer } from 'peer'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fixture } from './fixture.mjs'
import { launch } from '../server.mjs'
import { readFileSync } from 'node:fs'

const size = process.env.VIDEO_SIZE || '1920x1080'
const files = fixture(size)
const server = await launch({ local: true })
const signal = process.env.PUBLIC_SIGNAL ? null :
  await new Promise(resolve => PeerServer({ host: '127.0.0.1', port: 0 }, resolve))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
const errors = []
async function page(url) {
  const p = await browser.newPage()
  p.setDefaultTimeout(15000)
  p.on('pageerror', e => { errors.push(e); console.error(e) })
  p.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  await p.goto(url)
  if (signal) await p.evaluate(port => {
    const Original = window.Peer
    window.Peer = class extends Original {
      constructor(id) {
        super(id, { host: '127.0.0.1', port, secure: false, config: { iceServers: [] } })
      }
    }
  }, signal.address().port)
  return p
}
async function select(p, button, file) {
  const chooser = p.waitForEvent('filechooser')
  await p.click(button)
  await (await chooser).setFiles(file)
}

try {
  const host = await page(server.url)
  await select(host, '#open', [])
  await select(host, '#open', files.mkv)
  await host.waitForFunction(() => document.querySelector('video').readyState >= 2)
  await host.click('#invite')
  await host.waitForSelector('#address')
  const invite = new URL(await host.inputValue('#address'))
  const guest = await page(process.env.GUEST_PAGE ? process.env.GUEST_PAGE + invite.hash : invite.href)
  await guest.click('#open')
  await guest.waitForFunction(() => document.querySelector('video').readyState >= 2)
  for (const p of [host, guest]) {
    assert.equal(await p.locator('video').evaluate(v => `${v.videoWidth}x${v.videoHeight}`), size)
  }
  await host.click('#play')
  await guest.waitForFunction(() => document.querySelector('video').currentTime > 1)
  await guest.click('#play')
  for (const p of [host, guest]) await p.waitForFunction(() => document.querySelector('video').paused)
  const times = await Promise.all([host, guest].map(p => p.locator('video').evaluate(v => v.currentTime)))
  assert.ok(Math.abs(times[0] - times[1]) < .65, times.join('/'))
  await guest.keyboard.press('ArrowRight')
  await guest.waitForFunction(() => document.querySelector('#time').innerText >= '00:10' &&
    document.querySelector('video').readyState >= 2)
  await guest.waitForFunction(() => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.drawImage(document.querySelector('video'), 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 0 && v > 150)
  })
  await host.selectOption('#audio', '1')
  await select(host, '#add', files.sub)
  await host.waitForFunction(() => document.querySelector('#subs').value === 'external')
  await host.click('#play')
  await guest.waitForFunction(() => document.querySelector('video').currentTime > 1)
  await guest.close()
  await host.waitForFunction(() => document.querySelector('#count').textContent === '1 из 2')
  const items = [files.mp4, files.sub].map(path => readFileSync(path).toString('base64'))
  await host.evaluate(items => {
    const dataTransfer = new DataTransfer()
    items.forEach((value, i) => {
      const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0))
      dataTransfer.items.add(new File([bytes], i ? 'Тест.ass' : 'Кино.mp4'))
    })
    window.dispatchEvent(new DragEvent('drop', { dataTransfer }))
  }, items)
  await host.waitForFunction(() => document.querySelector('#filename').textContent.includes('Кино.mp4') &&
    document.querySelector('video').readyState >= 2 && document.querySelector('#subs').value === 'external')
  await select(host, '#change', files.mkv)
  await host.waitForFunction(() => document.querySelector('#filename').textContent.includes('.mkv') &&
    document.querySelector('video').readyState >= 2)
  assert.deepEqual(errors, [])
  console.log(`OK: ${size} browser picker, host + guest, play, pause, seek, audio, external ASS, disconnect, MP4 + ASS drop`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  signal?.close()
  server.close()
  files.cleanup()
  // PeerServer owns periodic timers.
  process.exit(process.exitCode ?? 0)
}
