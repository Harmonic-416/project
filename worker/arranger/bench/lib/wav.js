import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const FFMPEG = process.env.FFMPEG || 'ffmpeg'

/** Any audio file → { left, right } Float32Arrays at `rate` (ffmpeg). */
export function readAudio(path, rate = 44100) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', String(rate), '-'], { maxBuffer: 2 ** 31 })
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${path}: ${r.stderr}`)
  const all = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.byteLength / 4))
  const left = new Float32Array(all.length / 2)
  const right = new Float32Array(all.length / 2)
  for (let i = 0; i < left.length; i += 1) {
    left[i] = all[2 * i]
    right[i] = all[2 * i + 1]
  }
  return { left, right }
}

/** Write 16-bit PCM WAV from channel arrays (one or two). */
export function writeWav(path, channels, rate = 44100) {
  const n = channels[0].length
  const ch = channels.length
  const buf = Buffer.alloc(44 + n * ch * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * ch * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(ch, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * ch * 2, 28)
  buf.writeUInt16LE(ch * 2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * ch * 2, 40)
  let o = 44
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < ch; c += 1) {
      const v = Math.max(-1, Math.min(1, channels[c][i]))
      buf.writeInt16LE(Math.round(v * 32767), o)
      o += 2
    }
  }
  writeFileSync(path, buf)
}

export const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length))
