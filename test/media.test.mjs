import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fixture } from './fixture.mjs'
import { ffmpeg, inspect, transcode } from '../media.mjs'
import { launch } from '../server.mjs'

test('ASS is actually visible after seeking, embedded and external', async t => {
  const files = fixture()
  t.after(files.cleanup)
  for (const [file, sub] of [[files.mkv, 0], [files.mp4, 'external'], [files.mp4, 'off']]) {
    const info = await inspect(file)
    if (file === files.mkv) {
      assert.equal(info.subs[0].codec, 'ass')
      assert.equal(info.audio.length, 2)
    }
    const proc = transcode({ file, external: files.sub, info }, { start: 9, sub, audio: info.audio.length - 1 })
    const chunks = []
    let error = ''
    proc.stderr.on('data', data => { error += data })
    proc.stdout.on('data', data => chunks.push(data))
    const [exit] = await once(proc, 'close')
    assert.equal(exit, 0, error)
    const output = `${files.mp4}.result.mp4`
    writeFileSync(output, Buffer.concat(chunks))
    const frame = execFileSync(ffmpeg, ['-loglevel', 'error', '-i', output, '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'])
    assert.equal(frame.some(x => x > 200), sub !== 'off')
  }
})

test('guest server cannot access files or trigger the host picker', async t => {
  let called = false
  const server = await launch({ local: true, pick: () => { called = true } })
  t.after(server.close)
  for (const path of ['server.mjs', 'site.txt', 'package.json', 'video', 'stream', 'invite']) {
    assert.equal((await fetch(server.guestUrl + path)).status, 404)
  }
  for (const base of [server.guestUrl, server.url]) {
    const response = await fetch(base + 'video', {
      method: 'POST', headers: { Origin: server.guestUrl.slice(0, -1), 'X-Moonroom': '1' }
    })
    assert.ok(response.status >= 400)
  }
  assert.equal(called, false)
})
