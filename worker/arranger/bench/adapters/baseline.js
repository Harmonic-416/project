import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arrangeAudio } from '../../../../app/src/tabs/vocal/arrange/pipeline.js'
import { arrangeSong, leadLine } from '../../../../app/src/tabs/vocal/arrange/arrange.js'
import { beatClock } from '../../../../app/src/tabs/guitar/song/transcribe/beatWarp.js'
import { decodeFile, toModelRate } from '../../audio.js'
import { loadModels } from '../../models.js'
import { APP_KIND } from '../lib/chords.js'

/**
 * The bench adapter for the arranger as it is on harmonic/main
 * (app/src/tabs/vocal/arrange/): the same models and code the worker runs.
 *
 * Adapter contract (every strategy branch provides one, bench/adapters/<name>.js):
 *   name
 *   setup({ cacheDir }) → ctx                      load models once
 *   run(ctx, { audioPath, title, voicings, analysisFile, reuseAnalysis, truthPath })
 *     → { stages: { [stage]: ms },
 *         outputs: { [voicing]: { musicXml, melodyPart, transpose, toSeconds, key? } },
 *         diagnostics?: { melody, chords, beats, key } }
 *   - analysisFile / reuseAnalysis: where to cache the front end's output,
 *     and whether to reuse it (back-end iteration without the models).
 *   - truthPath: the song's truth.json (synthetic songs) — for the oracle
 *     adapter only; a real strategy must never read it.
 *   - musicXml: the arrangement.
 *   - melodyPart: index of the part that sings the tune.
 *   - transpose: semitones the arrangement moved the song by (the bench
 *     moves the written tune and chord symbols back before comparing).
 *   - toSeconds(q): score time in quarter notes from the start of bar 1
 *     → seconds in the recording. The bench reads the tune and the chord
 *     symbols from the MusicXML and maps them with this, so what is scored
 *     is what was written.
 *   - key (optional): { tonic, minor } the arrangement is written in.
 *   - diagnostics (optional, recording seconds, original key): the front
 *     end's raw output — melody [{ start, end, midi }], chords [{ start, end,
 *     root, kind }], beats [s], key { tonic, minor } — scored separately so
 *     a front-end change and a back-end change can be told apart.
 */

export const name = 'baseline'

export async function setup({ cacheDir }) {
  // The models load only when an analysis has to be computed: a replay from a saved one (--analysis-from) never touches them.
  return { cacheDir, models: null }
}

/** Beats → seconds along `beats`, the inverse of beatClock's toBeats (linear between beats, the median period outside). */
export function fromBeats(beats) {
  const { period } = beatClock(beats)
  const last = beats.length - 1
  return (b) => {
    if (beats.length < 2) return b * 0.5
    if (b <= 0) return beats[0] + b * period
    if (b >= last) return beats[last] + (b - last) * period
    const i = Math.floor(b)
    return beats[i] + (b - i) * (beats[i + 1] - beats[i])
  }
}

/** Where bar 1 of arrangeSong's score lies, in beats of the recording (as arrangeSong computes it). */
export function scoreOrigin(analysis) {
  const line = leadLine(analysis.notes)
  const { bars } = analysis
  const beatsPerBar = bars.beatsPerBar ?? 4
  const firstDownbeat = bars.firstDownbeat ?? 0
  const { toBeats } = beatClock(bars.beats)
  const earliest = toBeats(line[0].start)
  return firstDownbeat + (Math.floor((earliest + 0.5 / 4 - firstDownbeat) / beatsPerBar) - 1) * beatsPerBar
}

const plain = (key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value)

/** `pipeline` (optional): more of arrangeAudio's options, for adapters built on this one. */
export async function run(ctx, { audioPath, title, voicings, analysisFile = null, reuseAnalysis = false }, pipeline = {}) {
  const stages = {}
  let analysis = null
  if (reuseAnalysis && analysisFile && existsSync(analysisFile)) {
    analysis = JSON.parse(readFileSync(analysisFile, 'utf8'))
  } else {
    if (!ctx.models) ctx.models = await loadModels({ cacheDir: ctx.cacheDir, pitch: Boolean(ctx.pitch) })
    let t = Date.now()
    const audio = await decodeFile(audioPath)
    stages.decode = Date.now() - t
    let current = null
    let since = Date.now()
    await arrangeAudio(audio, {
      ...pipeline,
      models: ctx.models,
      toModelRate,
      voicing: voicings[0],
      title,
      onAnalysis: (a) => {
        analysis = a
      },
      onProgress: ({ stage }) => {
        if (stage === current) return
        if (current) stages[current] = (stages[current] ?? 0) + Date.now() - since
        current = stage
        since = Date.now()
      },
    })
    if (current) stages[current] = (stages[current] ?? 0) + Date.now() - since
    if (analysisFile) {
      mkdirSync(join(analysisFile, '..'), { recursive: true })
      writeFileSync(analysisFile, JSON.stringify({ title, ...analysis }, plain))
    }
  }

  const origin = scoreOrigin(analysis)
  const toTime = fromBeats(analysis.bars.beats)
  const toSeconds = (q) => toTime(origin + q)
  const outputs = {}
  for (const voicing of voicings) {
    const t = Date.now()
    const result = arrangeSong(analysis, { voicing, title })
    stages[`arrange:${voicing}`] = Date.now() - t
    outputs[voicing] = { musicXml: result.musicXml, melodyPart: result.melodyPart, transpose: result.shift, toSeconds, key: { tonic: result.key.tonic, minor: result.key.minor } }
  }

  // Front-end diagnostics: the lead line as heard (before the grid), the beat-by-beat chords, the beats.
  const beats = analysis.bars.beats
  const chordSegs = analysis.chords.map((c, i) => ({ start: beats[i], end: beats[i + 1] ?? beats[i] + 0.5, root: c ? c.root : null, kind: c ? APP_KIND[c.kind] ?? c.kind : null }))
  return {
    stages,
    outputs,
    diagnostics: {
      melody: leadLine(analysis.notes).map((n) => ({ start: n.start, end: n.end, midi: n.midi })),
      chords: chordSegs,
      beats,
    },
  }
}
