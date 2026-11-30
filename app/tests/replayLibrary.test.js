import { describe, expect, it } from 'vitest'
import {
  countSpots,
  describeProblems,
  judgeNote,
  mergeTake,
  recordingSlice,
  recordingTimeFor,
  summarize,
  takeCovers,
  takeForSpot,
  updateSpots,
} from '../src/tabs/vocal/practice/replayLibrary.js'
import { judgeNotes } from '../src/tabs/vocal/share/sharedAttempt.js'
import { melodyLine } from '../src/tabs/vocal/practice/practiceLogic.js'

// Eight one-second bars, two half-second notes each, except bar 4: one held note.
const BARS = 8
const measureTimes = Array.from({ length: BARS }, (_, i) => i)
const scoreNotes = []
for (let bar = 0; bar < BARS; bar += 1) {
  if (bar === 3) scoreNotes.push({ partIndex: 0, midi: 67, time: bar, duration: 1 })
  else {
    scoreNotes.push({ partIndex: 0, midi: 60 + bar, time: bar, duration: 0.5 })
    scoreNotes.push({ partIndex: 0, midi: 62 + bar, time: bar + 0.5, duration: 0.5 })
  }
}
const melody = melodyLine(scoreNotes)
const score = { measureTimes, duration: BARS }

/** Pitch frames every 20 ms over [from, to): `pitch(note)` gives the sung midi (null = silent). */
function sing(from, to, pitch = (note) => note.midi) {
  const samples = []
  for (let t = from; t < to - 1e-9; t += 0.02) {
    const note = melody.find((n) => t >= n.time && t < n.time + n.duration)
    const midi = note ? pitch(note, t) : null
    if (midi !== null && midi !== undefined) samples.push({ time: Math.round(t * 1000) / 1000, midi })
  }
  return samples
}

const inBar = (note, bar) => note.time >= bar - 1 && note.time < bar

describe('judging one note', () => {
  const note = { midi: 67, time: 2, duration: 1 }
  const frames = (midiAt) => Array.from({ length: 50 }, (_, i) => ({ time: 2 + i * 0.02, midi: midiAt(i) }))

  it('tells in tune, flat, sharp and missed apart', () => {
    expect(judgeNote(note, frames(() => 67.1)).kind).toBe('ok')
    const flat = judgeNote(note, frames(() => 66.6))
    expect(flat.kind).toBe('flat')
    expect(flat.cents).toBeCloseTo(-40)
    expect(judgeNote(note, frames(() => 67.45)).kind).toBe('sharp')
    expect(judgeNote(note, frames(() => 64)).kind).toBe('missed')
    expect(judgeNote(note, []).kind).toBe('missed')
  })

  it('folds octaves, like the rest of practice', () => {
    expect(judgeNote(note, frames(() => 55)).kind).toBe('ok')
    expect(judgeNote(note, frames(() => 54.6)).kind).toBe('flat')
  })

  it('calls a wandering note unsteady, but not a gentle vibrato', () => {
    expect(judgeNote(note, frames((i) => 67 + (i % 2 ? 0.6 : -0.6))).kind).toBe('unsteady')
    expect(judgeNote(note, frames((i) => 67 + 0.2 * Math.sin(i))).kind).toBe('ok')
  })

  it('judges pitch on the note itself, not the slide into it', () => {
    const slide = Array.from({ length: 8 }, (_, i) => ({ time: 1.84 + i * 0.02, midi: 66.1 }))
    expect(judgeNote(note, [...slide, ...frames(() => 67)]).kind).toBe('ok')
  })

  it('does not take a silent note for sung because its semitone neighbour was', () => {
    const [a, b] = [
      { midi: 60, time: 0, duration: 0.5 },
      { midi: 61, time: 0.5, duration: 0.5 },
    ]
    const samples = Array.from({ length: 25 }, (_, i) => ({ time: i * 0.02, midi: 60 }))
    expect(judgeNote(a, samples).kind).toBe('ok')
    expect(judgeNote(b, samples).kind).toBe('missed')
    // A note too short to catch on its own still gets the grace.
    expect(judgeNote({ midi: 60, time: 0.5, duration: 0.1 }, samples).kind).toBe('ok')
  })

  it('agrees with the Trouble spots rule when neighbours are not a semitone apart', () => {
    // A leaping line, so the grace around a note never catches its neighbour.
    const leaping = Array.from({ length: 12 }, (_, i) => ({ partIndex: 0, midi: 60 + (i % 3) * 5, time: i * 0.5, duration: 0.5 }))
    const line = melodyLine(leaping)
    const samples = []
    line.forEach((n, i) => {
      if (i % 4 === 1) return // silent
      for (let t = n.time; t < n.time + n.duration - 1e-9; t += 0.02) samples.push({ time: t, midi: i % 4 === 2 ? n.midi + 2 : n.midi - 0.4 })
    })
    const attempt = mergeTake(null, line, { from: 0, to: 6, samples })
    const { hit, missed } = judgeNotes(samples, leaping)
    const missedHere = line.filter((n) => attempt.verdicts[n.index].kind === 'missed').map((n) => n.index)
    expect(missed).toHaveLength(6)
    expect(missedHere).toEqual(missed.map((n) => n.index))
    expect(summarize(attempt, line)).toMatchObject({ sung: hit.length, missed: missed.length, offPitch: 6 })
  })
})

describe('takes', () => {
  it('covers only the notes it reached', () => {
    expect(takeCovers({ time: 2, duration: 1 }, 2, 3)).toBe(true)
    expect(takeCovers({ time: 1.5, duration: 1 }, 2, 3)).toBe(false) // began before the take
    expect(takeCovers({ time: 2, duration: 1 }, 0, 2.4)).toBe(false) // stopped before half of it
    expect(takeCovers({ time: 2, duration: 1 }, 0, 2.6)).toBe(true)
  })

  it('leaves notes before the start and after an early stop unjudged, not missed', () => {
    const attempt = mergeTake(null, melody, { from: 2, to: 5, samples: sing(2, 5) })
    const summary = summarize(attempt, melody)
    expect(summary).toMatchObject({ total: 15, judged: 5, sung: 5, missed: 0 })
    expect(attempt.verdicts[melody[0].index]).toBeUndefined()
  })

  it('re-judges only the bars a partial take covers and keeps the rest', () => {
    const first = mergeTake(null, melody, {
      from: 0,
      to: BARS,
      samples: sing(0, BARS, (n) => (inBar(n, 3) ? null : inBar(n, 6) ? n.midi - 0.45 : n.midi)),
    })
    expect(summarize(first, melody)).toMatchObject({ judged: 15, missed: 2, offPitch: 2 })

    const second = mergeTake(first, melody, { from: 2, to: 3, samples: sing(2, 3) })
    expect(summarize(second, melody)).toMatchObject({ judged: 15, missed: 0, offPitch: 2 })
    expect(first.verdicts[melody[4].index].kind).toBe('missed') // the old attempt is untouched
    expect(second.verdicts[melody[4].index]).toMatchObject({ kind: 'ok', take: 2 })
    expect(second.verdicts[melody[0].index].take).toBe(1)
    expect(second.revision).toBe(2)
  })

  it('swaps the trace inside the range and keeps it outside', () => {
    const first = mergeTake(null, melody, { from: 0, to: BARS, samples: sing(0, BARS, (n) => n.midi - 0.45) })
    const retake = sing(1.8, 3.2) // a little either side, as the mic really hears
    const second = mergeTake(first, melody, { from: 2, to: 3, samples: retake })
    const inside = second.samples.filter((s) => s.time >= 2 && s.time < 3)
    const outside = second.samples.filter((s) => s.time < 2 || s.time >= 3)
    expect(inside.every((s) => Number.isInteger(s.midi))).toBe(true)
    expect(outside.every((s) => !Number.isInteger(s.midi))).toBe(true)
    expect(second.samples.length).toBe(first.samples.length)
    expect(second.samples.map((s) => s.time)).toEqual([...second.samples.map((s) => s.time)].sort((a, b) => a - b))
  })

  it('drops a take once every note it judged has been sung again', () => {
    let attempt = mergeTake(null, melody, { from: 0, to: BARS, samples: sing(0, BARS), blob: 'full' })
    attempt = mergeTake(attempt, melody, { from: 2, to: 3, samples: sing(2, 3), blob: 'a' })
    attempt = mergeTake(attempt, melody, { from: 2, to: 3, samples: sing(2, 3), blob: 'b' })
    expect(attempt.takes.map((t) => t.blob)).toEqual(['full', 'b'])
    expect(attempt.takes.map((t) => t.id)).toEqual([1, 3])
    attempt = mergeTake(attempt, melody, { from: 0, to: BARS, samples: sing(0, BARS), blob: 'again' })
    expect(attempt.takes.map((t) => t.blob)).toEqual(['again'])
  })

  it('a take with no end runs to wherever the samples go', () => {
    const attempt = mergeTake(null, melody, { from: 6, samples: sing(6, BARS) })
    expect(summarize(attempt, melody)).toMatchObject({ judged: 4, sung: 4 })
  })
})

describe('spots', () => {
  // Bars 2–3 missed, the held note in bar 4 flat, bar 7 sharp on its second note.
  const rough = (n) => {
    if (inBar(n, 2) || inBar(n, 3)) return null
    if (inBar(n, 4)) return n.midi - 0.38
    if (inBar(n, 7) && n.time === 6.5) return n.midi + 0.42
    return n.midi
  }
  const first = mergeTake(null, melody, { from: 0, to: BARS, samples: sing(0, BARS, rough) })
  const spots = updateSpots([], first, melody, score)

  it('groups adjoining bad bars into one named spot on bar lines', () => {
    expect(spots.map((s) => [s.id, s.label, s.from, s.to])).toEqual([
      ['bars-2-4', 'Bars 2–4', 1, 4],
      ['bars-7-7', 'Bar 7', 6, 7],
    ])
    expect(spots[0]).toMatchObject({ kind: 'missed', status: 'open', tries: 0, detail: '4 missed, 1 flat', level: 'high' })
    expect(spots[0].problems).toHaveLength(5)
    expect(spots[0].noteIndices).toHaveLength(5)
    expect(spots[1]).toMatchObject({ kind: 'sharp', detail: 'sharp on G#4 (+42¢)', level: 'medium' })
    expect(countSpots(spots)).toEqual({ total: 2, open: 2, resolved: 0 })
  })

  it('names a single held note', () => {
    const attempt = mergeTake(null, melody, {
      from: 0,
      to: BARS,
      samples: sing(0, BARS, (n) => (inBar(n, 4) ? n.midi - 0.38 : n.midi)),
    })
    const [spot] = updateSpots([], attempt, melody, score)
    expect(`${spot.label} · ${spot.detail}`).toBe('Bar 4 · flat on the held G4 (−38¢)')
  })

  it('splits a long bad stretch into spots short enough to loop', () => {
    const attempt = mergeTake(null, melody, { from: 0, to: BARS, samples: [] })
    expect(updateSpots([], attempt, melody, score).map((s) => s.label)).toEqual(['Bars 1–4', 'Bars 5–8'])
  })

  it('finds nothing in a clean attempt, and nothing in bars never sung', () => {
    const clean = mergeTake(null, melody, { from: 0, to: BARS, samples: sing(0, BARS) })
    expect(updateSpots([], clean, melody, score)).toEqual([])
    const partial = mergeTake(null, melody, { from: 4, to: 6, samples: sing(4, 6) })
    expect(updateSpots([], partial, melody, score)).toEqual([])
  })

  it('follows a spot from open to improved to resolved across takes', () => {
    // Retake bars 2–4: bar 2 fixed, bar 3 still missed, the held note now fine.
    const take2 = { from: 1, to: 4, samples: sing(1, 4, (n) => (inBar(n, 3) ? null : n.midi)) }
    const second = mergeTake(first, melody, take2)
    const after2 = updateSpots(spots, second, melody, score, take2)
    expect(after2[0]).toMatchObject({ id: 'bars-2-4', status: 'improved', tries: 1, detail: '2 notes missed' })
    expect(after2[0].baseline).toMatchObject({ problems: 5, detail: '4 missed, 1 flat' })
    expect(after2[1]).toMatchObject({ id: 'bars-7-7', status: 'open', tries: 0 })

    const take3 = { from: 1, to: 4, samples: sing(1, 4) }
    const third = mergeTake(second, melody, take3)
    const after3 = updateSpots(after2, third, melody, score, take3)
    expect(after3[0]).toMatchObject({ status: 'resolved', tries: 2, problems: [], detail: '' })
    expect(after3[0].baseline.detail).toBe('4 missed, 1 flat')
    expect(countSpots(after3)).toEqual({ total: 2, open: 1, resolved: 1 })
  })

  it('reopens a resolved spot that goes wrong again, and no worse a take leaves it open', () => {
    const fix = { from: 6, to: 7, samples: sing(6, 7) }
    const fixed = mergeTake(first, melody, fix)
    const afterFix = updateSpots(spots, fixed, melody, score, fix)
    expect(afterFix[1].status).toBe('resolved')

    const slip = { from: 6, to: 7, samples: [] }
    const slipped = mergeTake(fixed, melody, slip)
    const afterSlip = updateSpots(afterFix, slipped, melody, score, slip)
    expect(afterSlip[1]).toMatchObject({ status: 'open', tries: 2, detail: '2 notes missed' })
    expect(afterSlip).toHaveLength(2)
  })

  it('adds a new spot when a retake breaks bars that were fine', () => {
    const wide = { from: 4, to: 7, samples: sing(4, 7, (n) => (inBar(n, 5) ? null : n.midi)) }
    const attempt = mergeTake(first, melody, wide)
    const after = updateSpots(spots, attempt, melody, score, wide)
    expect(after.map((s) => [s.id, s.status, s.tries])).toEqual([
      ['bars-2-4', 'open', 0],
      ['bars-5-5', 'open', 0],
      ['bars-7-7', 'resolved', 1],
    ])
  })

  it('picks the take that last sang a spot for playback', () => {
    const full = mergeTake(null, melody, { from: 0, to: BARS, samples: sing(0, BARS, rough), blob: 'full' })
    const found = updateSpots([], full, melody, score)
    expect(takeForSpot(full, found[0]).blob).toBe('full')
    const retaken = mergeTake(full, melody, { from: 1, to: 4, samples: sing(1, 4), blob: 'retake' })
    expect(takeForSpot(retaken, found[0]).blob).toBe('retake')
    expect(takeForSpot(retaken, found[1]).blob).toBe('full')
  })
})

describe('describing problems', () => {
  it('counts when there are several', () => {
    const p = (kind) => ({ kind, midi: 60, duration: 0.5, cents: kind === 'flat' ? -40 : 40 })
    expect(describeProblems([p('missed'), p('missed'), p('missed')], 0.5)).toBe('3 notes missed')
    expect(describeProblems([p('flat'), p('flat'), p('missed')], 0.5)).toBe('2 flat, 1 missed')
    expect(describeProblems([p('unsteady')], 0.5)).toBe('unsteady on C4')
    expect(describeProblems([p('missed')], 0.5)).toBe('missed C4')
    expect(describeProblems([], 0.5)).toBe('')
  })
})

describe('finding a score range in a take’s recording', () => {
  // 2 s of count-in, then bars 3–5 at half tempo (score 2 → 5 over recording 2 → 8).
  const anchors = [
    [2, 2],
    [4, 3],
    [6, 4],
    [8, 5],
  ]

  it('maps score time through the anchors', () => {
    expect(recordingTimeFor(anchors, 2)).toBeCloseTo(2)
    expect(recordingTimeFor(anchors, 3.5)).toBeCloseTo(5)
    expect(recordingTimeFor(anchors, 5)).toBeCloseTo(8)
  })

  it('knows what the take does not hold', () => {
    expect(recordingTimeFor(anchors, 1)).toBeNull()
    expect(recordingTimeFor(anchors, 6)).toBeNull()
    expect(recordingTimeFor([], 3)).toBeNull()
    expect(recordingSlice(anchors, 0, 1)).toBeNull()
  })

  it('skips a pause, where the recording runs on and the score stands still', () => {
    const paused = [
      [0, 0],
      [1, 1],
      [4, 1],
      [5, 2],
    ]
    expect(recordingTimeFor(paused, 1.5)).toBeCloseTo(4.5)
  })

  it('pads the slice without running before the start of the audio', () => {
    expect(recordingSlice(anchors, 3, 4)).toEqual({ offset: 3.85, duration: expect.closeTo(2.45) })
    expect(recordingSlice([[0.05, 0], [1.05, 1]], 0, 1).offset).toBe(0)
  })
})
