import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { decodeFile } from '../../audio.js'
import { RATE, loudness, trackPitch } from '../../../../app/src/tabs/vocal/arrange/pitch.js'

/**
 * The melody front end's expensive half, run once and kept, so every
 * note-segmentation variant replays from it (bench/melody/eval.js):
 *
 *   node --import ./register.js bench/melody/cache.js sep <outDir> <id>=<audio> …
 *     htdemucs_6s vocals (the arranger's own separator) → <outDir>/<id>/vocals.wav
 *     (44.1 kHz stereo), then RMVPE on them → <outDir>/<id>/f0.vocals.json
 *   node --import ./register.js bench/melody/cache.js f0 <outDir> <id>=<wav> <tag>
 *     RMVPE on any audio (a lead-vocal stem, a clean voice) → <outDir>/<id>/f0.<tag>.json
 *
 *   node --import ./register.js bench/melody/cache.js mms <outDir> <id> …
 *     the MMS aligner's emissions on <outDir>/<id>/vocals.wav → mms.logp.bin (+ .json),
 *     what lyricsFirst.js reads as its `emissionsFile`
 *
 * CACHE_DIR: where the models are (default ~/.cache/harmonic-arranger).
 * f0 JSON: { hop, offset, threshold, hz[], confidence[], db[] (loudness per
 * frame), seconds, ms: { separate, pitch } }. Audio stays out of git
 * (outDir is a scratch folder).
 */

const CACHE = process.env.CACHE_DIR || join(process.env.HOME, '.cache/harmonic-arranger')
const [mode, outDir, ...rest] = process.argv.slice(2)
const ort = await import('onnxruntime-node')
const rmvpe = new Uint8Array(readFileSync(join(CACHE, 'rmvpe.onnx')))

function writeWav(path, channels, rate) {
  const n = channels[0].length
  const data = Buffer.alloc(n * channels.length * 2)
  for (let i = 0; i < n; i += 1)
    for (let c = 0; c < channels.length; c += 1) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(channels[c][i] * 32767))), (i * channels.length + c) * 2)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels.length, 22); h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * channels.length * 2, 28); h.writeUInt16LE(channels.length * 2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  writeFileSync(path, Buffer.concat([h, data]))
}

function mono16k(path) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 })
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 4)))
}

async function f0Of(voice, file, extra = {}) {
  const t = Date.now()
  const f0 = await trackPitch(voice, { runtime: ort, model: rmvpe, kind: 'rmvpe' })
  const db = loudness(voice, { frames: f0.hz.length })
  const out = { hop: f0.hop, offset: f0.offset, threshold: f0.threshold, seconds: voice.length / RATE, hz: Array.from(f0.hz, (x) => Math.round(x * 100) / 100), confidence: Array.from(f0.confidence, (x) => Math.round(x * 1000) / 1000), db: Array.from(db, (x) => Math.round(x * 10) / 10), ms: { ...extra, pitch: Date.now() - t } }
  writeFileSync(file, JSON.stringify(out))
  return out
}

if (mode === 'mms') {
  const { emissionsFor } = await import('../../forcedAlign.js')
  for (const id of rest) {
    const t = Date.now()
    const em = await emissionsFor(mono16k(join(outDir, id, 'vocals.wav')), { runtime: ort, cacheDir: CACHE })
    const V = em.logp[0].length
    const all = new Float32Array(em.logp.length * V)
    em.logp.forEach((row, k) => all.set(row, k * V))
    const file = join(outDir, id, 'mms.logp.bin')
    writeFileSync(file, Buffer.from(all.buffer))
    writeFileSync(`${file}.json`, JSON.stringify({ T: em.logp.length, V, perFrame: em.perFrame, ms: Date.now() - t }))
    console.log(id, 'mms', Date.now() - t, 'ms;', em.logp.length, 'frames')
  }
  process.exit(0)
}
for (const pair of mode === 'f0' ? rest.slice(0, -1) : rest) {
  const [id, path] = pair.split(/=(.*)/s)
  const dir = join(outDir, id)
  mkdirSync(dir, { recursive: true })
  if (mode === 'sep') {
    const vocalsWav = join(dir, 'vocals.wav')
    let ms = 0
    if (!existsSync(vocalsWav)) {
      const { separateSources } = await import('../../../../app/src/tabs/guitar/song/transcribe/separate.js')
      const separator = new Uint8Array(readFileSync(join(CACHE, 'htdemucs_6s_s78_fp16w_ca.onnx')))
      const { left, right } = await decodeFile(path)
      const t = Date.now()
      const stems = await separateSources([left, right], { sources: { vocals: 'vocals' }, runtime: ort, model: separator })
      ms = Date.now() - t
      writeWav(vocalsWav, stems.vocals, 44100)
    }
    const f = await f0Of(mono16k(vocalsWav), join(dir, 'f0.vocals.json'), { separate: ms })
    console.log(id, 'separate', ms, 'ms; pitch', f.ms.pitch, 'ms;', f.seconds.toFixed(1), 's')
  } else if (mode === 'f0') {
    const tag = rest.at(-1)
    const f = await f0Of(mono16k(path), join(dir, `f0.${tag}.json`))
    console.log(id, tag, 'pitch', f.ms.pitch, 'ms;', f.seconds.toFixed(1), 's')
  } else throw new Error(`mode: sep | f0, not ${mode}`)
}
