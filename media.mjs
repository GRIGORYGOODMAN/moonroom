import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const run = promisify(execFile)
const binary = name => process.platform === 'win32'
  ? fileURLToPath(new URL(`node_modules/@cherrystudio/ffmpeg-win32-x64/${name}.exe`, import.meta.url))
  : name
export const ffmpeg = binary('ffmpeg')
export const ffprobe = binary('ffprobe')

const localSource = file => file.startsWith('http://127.0.0.1:')
const protocols = file => localSource(file) ? 'http,tcp' : 'file'

export async function inspect(file) {
  const { stdout } = await run(ffprobe, [
    '-v', 'error', '-protocol_whitelist', protocols(file), '-show_entries',
    'format=duration:stream=codec_type,codec_name:stream_tags=title,language:stream_disposition=attached_pic',
    '-of', 'json', file
  ], { windowsHide: true, timeout: 30000 })
  const { format, streams } = JSON.parse(stdout)
  const duration = Number(format.duration)
  if (!Number.isFinite(duration) || duration <= 0 ||
      !streams.some(s => s.codec_type === 'video' && !s.disposition.attached_pic)) {
    throw Error('В файле нет видео с известной длительностью.')
  }
  const tracks = type => streams.filter(s => s.codec_type === type).map((s, index) => ({
    index, codec: s.codec_name,
    title: [s.tags?.language, s.tags?.title].filter(Boolean).join(' · ') || `Дорожка ${index + 1}`
  }))
  return {
    title: basename(file), duration, audio: tracks('audio'),
    subs: tracks('subtitle').filter(s => ['ass', 'ssa', 'subrip', 'mov_text', 'webvtt'].includes(s.codec))
  }
}

// FFmpeg parses a filter graph, then the options inside each filter.
function subtitleName(path) {
  const name = localSource(path) ? path : `./${basename(path)}`
  return name.replace(/[\\':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&')
}

export function transcode({ file, info, external }, { start, audio, sub, kbps = 0 }) {
  const withAudio = info.audio.length > 0
  const embedded = info.subs.find(s => s.index === sub)
  if (!Number.isInteger(kbps) || kbps < 0 || kbps > 50000 ||
      !Number.isFinite(start) || start < 0 || start >= info.duration ||
      (withAudio && !info.audio.some(t => t.index === audio)) ||
      !(sub === 'off' || embedded || (sub === 'external' && external))) {
    throw Error('Проверьте выбранные дорожки и время.')
  }
  const subtitles = embedded ? file : sub === 'external' ? external : null
  const filters = []
  if (subtitles) {
    // Restore the original timeline for libass, including after a seek.
    filters.push(`setpts=PTS+${start}/TB`,
      `subtitles=filename=${subtitleName(subtitles)}:si=${embedded?.index ?? 0}`,
      `setpts=PTS-${start}/TB`)
  }
  // H.264 4:2:0 needs even dimensions. Pad an odd edge instead of scaling the frame.
  filters.push('pad=ceil(iw/2)*2:ceil(ih/2)*2')
  return spawn(ffmpeg, [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String(start), '-protocol_whitelist', protocols(file),
    '-i', file, '-map', '0:V:0', ...(withAudio ? ['-map', `0:a:${audio}`] : []),
    '-map_metadata', '-1', '-map_chapters', '-1', '-vf', filters.join(','),
    '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough',
    '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '21', '-g', '30',
    ...(kbps ? ['-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`] : []),
    '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000',
    '-f', 'mp4', 'pipe:1'
  ], { cwd: localSource(file) ? undefined : dirname(subtitles || file), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
}
