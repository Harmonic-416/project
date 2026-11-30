import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arrangeAudio } from '../../app/src/tabs/vocal/arrange/pipeline.js'
import { decodeFile, downloadAudio, toModelRate, videoInfo } from './audio.js'
import { arrangerConfig, describeConfig } from './config.js'
import { loadModels } from './models.js'
import { lyricsFor } from './songLyrics.js'

/**
 * Arrange one song without Supabase, to try the worker's pipeline:
 *   npm run once -- <YouTube id | audio file> [out.musicxml] [solo_ttbb|ttbb|satb|tb]
 * The arranger's switches (config.js: ARRANGER_FRONT, ARRANGER_TEXTURE,
 * ARRANGER_SOLO) apply as in the worker. At the end it prints each stage's
 * wall time and the process's peak resident memory.
 * With ANALYSIS=<file.json> in the environment, what the models heard
 * (arrangeAudio's onAnalysis) is saved there too, so the arranger alone can
 * be run again on it (app/src/tabs/vocal/arrange/replay.js).
 */
const [source, out = 'arrangement.musicxml', voicing = 'ttbb'] = process.argv.slice(2)
if (!source) {
  console.error('usage: npm run once -- <YouTube id | audio file> [out.musicxml] [solo_ttbb|ttbb|satb|tb]')
  process.exit(2)
}
const started = Date.now()
const seconds = () => ((Date.now() - started) / 1000).toFixed(1)
const config = arrangerConfig()
for (const warning of config.warnings) console.warn(warning)
console.log(`arranger: ${describeConfig(config)}`)
let peak = process.memoryUsage().rss
const sampler = setInterval(() => {
  peak = Math.max(peak, process.memoryUsage().rss)
}, 200)
sampler.unref()
const stageMs = {}
let stageNow = 'models'
let stageSince = Date.now()
const enter = (name) => {
  stageMs[stageNow] = (stageMs[stageNow] ?? 0) + Date.now() - stageSince
  stageNow = name
  stageSince = Date.now()
}
const models = await loadModels({ cacheDir: process.env.CACHE_DIR || join(process.env.HOME, '.cache/harmonic-arranger'), pitch: config.frontEnd === 'separation', aligner: config.solo === 'lyrics' })
const work = mkdtempSync(join(tmpdir(), 'arranger-'))
try {
  let file = source
  let title = source.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '')
  let lyrics = null
  if (/^[A-Za-z0-9_-]{11}$/.test(source)) {
    const info = await videoInfo(source)
    title = info.title
    lyrics = lyricsFor(info, { cacheDir: process.env.CACHE_DIR || join(process.env.HOME, '.cache/harmonic-arranger'), solo: config.solo, log: console.log })
    console.log(`[${seconds()} s] ${title} (${info.duration} s)`)
    enter('download')
    file = await downloadAudio(source, work)
  }
  enter('decode')
  const audio = await decodeFile(file)
  console.log(`[${seconds()} s] decoded ${(audio.song.length / 22050).toFixed(1)} s`)
  let last = ''
  const result = await arrangeAudio(audio, {
    models,
    toModelRate,
    voicing,
    title,
    frontEnd: config.frontEnd,
    texture: config.texture,
    lyrics: lyrics?.hear,
    solo: lyrics?.solo ?? null,
    onAnalysis: process.env.ANALYSIS
      ? (analysis) => {
          const plain = (key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value)
          writeFileSync(process.env.ANALYSIS, JSON.stringify({ title, ...analysis }, plain))
          console.log(`[${seconds()} s] analysis saved to ${process.env.ANALYSIS}`)
        }
      : undefined,
    onProgress: ({ stage, label, value }) => {
      if (stage !== stageNow) enter(stage)
      const line = `${label} ${Math.floor(value * 20) * 5}%`
      if (line !== last) console.log(`[${seconds()} s] ${(last = line)}`)
    },
  })
  writeFileSync(out, result.musicXml)
  console.log(`[${seconds()} s] ${out}: ${result.key.name}, moved ${result.shift} semitones, ${Math.round(result.bpm)} BPM, ${result.measures} bars`)
  for (const part of result.parts) console.log(`  ${part.name}: ${part.events.length} notes, ${part.events.filter((e) => e.lyric).length} with words`)
  if (lyrics) console.log(`  lyrics: ${lyrics.source() ?? 'none'}`)
  if (result.solo) console.log(`  solo: ${result.solo.path}${result.solo.reason ? ` (${result.solo.reason})` : ''}`)
  enter('done')
  peak = Math.max(peak, process.memoryUsage().rss)
  console.log(`  stages (s): ${Object.entries(stageMs).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)}`).join(', ')}`)
  console.log(`  total ${seconds()} s, peak RSS ${Math.round(peak / 2 ** 20)} MiB`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
