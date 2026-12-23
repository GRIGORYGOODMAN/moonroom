import { PeerServer } from 'peer'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fixture } from './fixture.mjs'
import { launch } from '../server.mjs'

const size = process.env.VIDEO_SIZE || '1920x1080'
const files = fixture(size)
const server = await launch({ local: true, pick: subs => subs ? files.sub : files.mkv })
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
try {
  const host = await page(server.url)
  await host.click('#open')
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
  await host.selectOption('#audio', '1')
  await host.click('#add')
  await host.waitForFunction(() => document.querySelector('#subs').value === 'external')
  await host.click('#play')
  await guest.waitForFunction(() => document.querySelector('video').currentTime > 1)
  await guest.close()
  await host.waitForFunction(() => document.querySelector('#count').textContent === '1 из 2')
  assert.deepEqual(errors, [])
  console.log(`OK: ${size} host + guest, play, pause, seek, audio, external ASS, disconnect`)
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
