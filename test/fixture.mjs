import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ffmpeg } from '../media.mjs'

export function fixture(size = '640x360') {
  const dir = mkdtempSync(join(tmpdir(), 'moon-'))
  const mp4 = join(dir, 'test.mp4')
  const mkv = join(dir, "Кино [1], it's.mkv")
  const sub = join(dir, "Тест [01], it's.ass")
  writeFileSync(sub, `[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,20,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:06.00,0:00:19.00,Default,,0,0,0,,Привет из зала!
`)
  const run = args => execFileSync(ffmpeg, ['-loglevel', 'error', ...args])
  run(['-f', 'lavfi', '-i', `color=black:s=${size}:r=24:d=20`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', mp4])
  run(['-i', mp4, '-i', sub, '-map', '0:v', '-map', '0:a', '-map', '0:a', '-map', '1:s', '-c', 'copy', mkv])
  return { mkv, mp4, sub, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
}
