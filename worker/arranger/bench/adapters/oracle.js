import { readFileSync } from 'node:fs'
import { arrangeSong } from '../../../../app/src/tabs/vocal/arrange/arrange.js'
import { chordId } from '../../../../app/src/tabs/guitar/song/transcribe/chords.js'
import { fromBeats, scoreOrigin } from './baseline.js'

/**
 * The current arranger (arrangeSong) fed the truth instead of what the
 * models heard: the melody notes, the chord on every beat and the beats
 * from truth.json. It scores the back end alone — the ceiling a perfect
 * front end would reach with today's arranger — and is the yardstick for
 * back-end strategies. Synthetic songs only (real ones have no truth).
 * ORACLE_ARRANGE_OPTS='{"chordGrid":"beat"}' adds options to arrangeSong
 * (an ablation: the truth's chords on every beat instead of by the half-bar).
 */

export const name = 'oracle'

export async function setup() {
  return { options: process.env.ORACLE_ARRANGE_OPTS ? JSON.parse(process.env.ORACLE_ARRANGE_OPTS) : {} }
}

const APP = { maj: 'major', min: 'minor', 7: '7', maj7: 'maj7', m7: 'm7', sus2: 'sus2', sus4: 'sus4', dim: 'dim', dim7: 'dim', hdim7: 'dim', aug: 'aug', 5: '5' }

/** truth.json → arrangeSong's analysis ({ notes, chords, bars }). */
export function truthAnalysis(truth) {
  const notes = truth.melody.map((n) => ({ startTimeSeconds: n.start, durationSeconds: n.end - n.start, pitchMidi: n.midi, amplitude: 0.8 }))
  const chordAt = (t) => truth.chords.find((c) => c.start <= t + 1e-6 && t + 1e-6 < c.end) ?? null
  const chords = truth.beats.map((t) => {
    const c = chordAt(t)
    if (!c || c.root === null) return null
    const kind = APP[c.kind] ?? 'major'
    return { root: c.root, kind, id: chordId(c.root, kind) }
  })
  const firstDownbeat = Math.max(0, truth.beats.findIndex((b) => Math.abs(b - truth.downbeats[0]) < 1e-3))
  return { notes, chords, bars: { beats: truth.beats, beatsPerBar: truth.beatsPerBar, firstDownbeat }, words: null, profiles: null }
}

export async function run(ctx, { title, voicings, truthPath }) {
  if (!truthPath) throw new Error('the oracle needs a song with truth (synthetic songs only)')
  const analysis = truthAnalysis(JSON.parse(readFileSync(truthPath, 'utf8')))
  const origin = scoreOrigin(analysis)
  const toTime = fromBeats(analysis.bars.beats)
  const toSeconds = (q) => toTime(origin + q)
  const stages = {}
  const outputs = {}
  for (const voicing of voicings) {
    const t = Date.now()
    const result = arrangeSong(analysis, { voicing, title, ...ctx.options })
    stages[`arrange:${voicing}`] = Date.now() - t
    outputs[voicing] = { musicXml: result.musicXml, melodyPart: result.melodyPart, transpose: result.shift, toSeconds, key: { tonic: result.key.tonic, minor: result.key.minor } }
  }
  return { stages, outputs }
}
