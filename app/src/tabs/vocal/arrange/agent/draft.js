import { SLOTS_PER_BEAT } from '../../../guitar/song/transcribe/scoreXml.js'
import { estimateKey, placeTune, songTrack } from '../arrange.js'
import { planLyrics, syllables } from '../lyrics.js'
import { BOUNDS } from './schema.js'

/**
 * The melody agent's input: today's tune (arrange.js's placeTune, the
 * first half of arrangeSong) as a MelodyDraft on the bar/beat grid, with
 * ids, the words placed on it (lyrics.js's planLyrics) and the evidence
 * the draft threw away or doubted. Pitches are the recording's (before
 * the tune is moved to its part); `start`/`end` are sixteenth slots from
 * bar 1; `bar`/`beat` are for reading only.
 *
 *   draft note: { id, bar, beat, start, end, midi, amp, syllable?: { word, from, to } }
 *     (`from`…`to`: which of the word's syllables the note sings; one, or
 *     the rest of the word on its last note)
 *
 * Pure; see agent-design.md §1a.
 */

const MAX_DROPPED = 60 // evidence notes shown to the model, the loudest first
const OVERTONES = [12, 19, 24]
const BLEED_MARGIN = 7 // semitones

/** Where a slot is, for people and models: { bar (from 1), beat (from 1, fractions for off-beats) }. */
export function position(slot, beatsPerBar) {
  const perBar = beatsPerBar * SLOTS_PER_BEAT
  return { bar: Math.floor(slot / perBar) + 1, beat: 1 + (slot % perBar) / SLOTS_PER_BEAT }
}

/** The measures an arrangement of `notes` has: to the bar after the last note ends (as writeParts counts them). */
export const measuresOf = (notes, beatsPerBar) => Math.ceil(notes.at(-1).end / (beatsPerBar * SLOTS_PER_BEAT)) + 1

const round2 = (x) => Math.round(x * 100) / 100

/**
 * `analysis` ({ notes, chords, bars, words, profiles }, arrangeAudio's) →
 * { draft (MelodyDraft, plain JSON), context (the grid closure, today's
 * chord track, the scale, the words in seconds: what the later stages
 * need and the model never sees) }, or null when no singing was heard.
 * `sendWords: false` leaves the words and syllables out of the draft.
 */
export function draftMelody(analysis, { sendWords = true } = {}) {
  const tune = placeTune({ ...analysis, words: null })
  if (!tune) return null
  const { placed, grid, line } = tune
  const { track, scale, heard, fromProfiles } = songTrack(analysis, tune)
  const words = analysis.words?.length ? analysis.words : null
  const wordsOnGrid = words ? words.map((w, id) => ({ id, text: w.text, start: grid.toSlot(w.start), end: grid.toSlot(w.end), syllables: syllables(w.text) })) : null
  const plan = words ? planLyrics(placed, words, grid.toSlot) : []
  const syllableAt = new Map()
  for (const { word, notes, ranges } of plan) notes.forEach((n, i) => syllableAt.set(n, { word, from: ranges[i][0], to: ranges[i][1] }))

  const lineSlots = line.map((n) => ({ start: grid.toSlot(n.start), end: grid.toSlot(n.end), midi: n.midi, amplitude: n.amplitude }))
  const ampOf = (e) => {
    const over = lineSlots.filter((n) => n.start < e.end && Math.max(n.end, n.start + 1) > e.start)
    const same = over.filter((n) => n.midi === e.midi)
    const pool = same.length ? same : over
    return pool.length ? round2(Math.max(...pool.map((n) => n.amplitude))) : 0.5
  }
  const notes = placed.map((e, i) => ({
    id: `n${i}`,
    ...position(e.start, grid.beatsPerBar),
    start: e.start,
    end: e.end,
    midi: e.midi,
    amp: ampOf(e),
    ...(sendWords && syllableAt.has(i) ? { syllable: syllableAt.get(i) } : {}),
  }))
  const scaleList = scale ? [...scale].sort((a, b) => a - b) : null
  const measures = measuresOf(placed, grid.beatsPerBar)

  const draft = {
    grid: { beatsPerBar: grid.beatsPerBar, slotsPerBeat: SLOTS_PER_BEAT, measures, bpm: Math.round(60 / grid.period) },
    scale: scaleList,
    keyGuess: estimateKey(placed, []).name,
    notes,
    words: sendWords ? wordsOnGrid : null,
    evidence: evidenceFor(analysis.notes, line, notes, { grid, scale, wordsOnGrid: sendWords ? wordsOnGrid : null, measures }),
  }
  return { draft, context: { grid, line, placed, track, scale, heard, fromProfiles, profiles: analysis.profiles ?? null, words, wordsOnGrid, sendWords } }
}

/** What the draft threw away or doubted, for the model to judge (agent-design.md §1a's `evidence`). */
function evidenceFor(raw, line, notes, { grid, scale, wordsOnGrid, measures }) {
  const kept = new Set(line.map((n) => `${n.start}:${n.midi}`))
  const total = measures * grid.beatsPerBar * SLOTS_PER_BEAT
  // Well outside where the singer mostly sings (a fifth past the 10th–90th percentile): an instrument, or a backing voice.
  const sungPitches = line.map((n) => n.midi).sort((a, b) => a - b)
  const usual = [sungPitches[Math.floor(0.1 * (sungPitches.length - 1))] - BLEED_MARGIN, sungPitches[Math.ceil(0.9 * (sungPitches.length - 1))] + BLEED_MARGIN]
  const dropped = raw
    .filter((n) => !kept.has(`${n.startTimeSeconds}:${n.pitchMidi}`))
    .map((n) => {
      const start = grid.toSlot(n.startTimeSeconds)
      const end = Math.max(start + 1, grid.toSlot(n.startTimeSeconds + n.durationSeconds))
      const overtone = line.some((l) => l.start < n.startTimeSeconds + n.durationSeconds && l.end > n.startTimeSeconds && OVERTONES.includes(Math.abs(n.pitchMidi - l.midi)))
      const bleed = n.pitchMidi < usual[0] || n.pitchMidi > usual[1]
      const why = n.durationSeconds < 0.08 ? 'short' : overtone ? 'overtone' : bleed ? 'bleed' : 'overlap'
      return { start, end, midi: n.pitchMidi, amp: round2(n.amplitude ?? 0.5), why }
    })
    .filter((n) => n.start >= 0 && n.start < total)
    .sort((a, b) => b.amp - a.amp)
    .slice(0, MAX_DROPPED)
    .sort((a, b) => a.start - b.start)
  const leaps = []
  for (let i = 1; i < notes.length; i += 1) {
    const semitones = notes[i].midi - notes[i - 1].midi
    if (Math.abs(semitones) > BOUNDS.evidenceLeap) leaps.push({ from: notes[i - 1].id, to: notes[i].id, semitones })
  }
  const evidence = { dropped, leaps, outOfScale: scale ? notes.filter((n) => !scale.has(n.midi % 12)).map((n) => n.id) : [] }
  if (wordsOnGrid) {
    const worded = notes.map((n, i) => (n.syllable ? i : -1)).filter((i) => i >= 0)
    const unwordedRuns = []
    if (worded.length) {
      let run = []
      for (let i = worded[0]; i <= worded.at(-1); i += 1) {
        if (!notes[i].syllable) run.push(i)
        if (notes[i].syllable || i === worded.at(-1)) {
          if (run.length >= 3) unwordedRuns.push({ from: notes[run[0]].id, to: notes[run.at(-1)].id })
          run = []
        }
      }
    }
    const placedWords = new Set(notes.filter((n) => n.syllable).map((n) => n.syllable.word))
    evidence.unwordedRuns = unwordedRuns
    evidence.wordsUnplaced = wordsOnGrid.filter((w) => !placedWords.has(w.id)).map((w) => w.id)
  }
  return evidence
}
