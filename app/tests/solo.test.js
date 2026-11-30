import { describe, expect, it } from 'vitest'
import { lineWords, lrcOffset, scaleOf, syllableNotes, toScale } from '../src/tabs/vocal/arrange/solo.js'

const hop = 0.01
const hzOf = (midi) => 440 * 2 ** ((midi - 69) / 12)

/** An f0 track from runs of [midi or null, seconds], with an optional per-frame wobble. */
function track(runs, wobble = () => 0) {
  const hz = []
  for (const [midi, seconds] of runs) for (let i = 0; i < Math.round(seconds / hop); i += 1) hz.push(midi === null ? 0 : hzOf(midi + wobble(hz.length)))
  return { hz: Float32Array.from(hz), db: Float32Array.from(hz, (f) => (f > 0 ? -10 : -80)), hop, offset: 0 }
}

describe('the lyrics-first solo', () => {
  it('splits a lyric line into sung words and syllables', () => {
    expect(lineWords('Are you gonna take me home tonight?').map((w) => w.text)).toEqual(['Are', 'you', 'gonna', 'take', 'me', 'home', 'tonight'])
    expect(lineWords('tonight?')[0].syllables.length).toBe(2)
    expect(lineWords('  -- ')).toEqual([])
  })

  it('snaps a note into the scale only near the boundary', () => {
    const C = scaleOf([60, 62, 64, 65, 67, 69, 71, 60, 67, 64])
    expect(C.tonic).toBe(0)
    expect(toScale(65.6, C)).toBe(65) // F# sung 40 cents flat → F
    expect(toScale(66.0, C)).toBe(66) // a clean F# stays
    expect(toScale(64.3, C)).toBe(64)
  })

  it('finds the offset of synced line times', () => {
    const voiced = new Uint8Array(1000)
    for (const start of [2.3, 5.3]) for (let t = start / hop; t < (start + 1.5) / hop; t += 1) voiced[t] = 1
    expect(lrcOffset([2, 5], voiced, { range: 1 })).toBeCloseTo(0.3, 1)
  })

  it('gives each syllable one note, with no wobble inside a held note', () => {
    // "home" held on 62 with ±0.4 semitone of drift, then "to" on 64, "night" on 65.
    const f0 = track([[null, 0.2], [62, 0.8], [64, 0.3], [65, 0.6], [null, 0.3]], (t) => (t > 20 && t < 100 ? 0.4 * Math.sin(t / 7) : 0))
    const syl = [
      { text: 'home', word: 0, start: 0.2 },
      { text: 'to', word: 1, start: 1.0 },
      { text: 'night', word: 1, start: 1.3, lineEnd: 2.2 },
    ]
    const { notes, syllables } = syllableNotes(syl, f0)
    expect(notes.map((n) => n.pitchMidi)).toEqual([62, 64, 65])
    expect(notes.map((n) => n.startTimeSeconds)).toEqual([0.2, 1.0, 1.3])
    expect(syllables.map((s) => s.notes)).toEqual([1, 1, 1])
  })

  it('makes a melisma only where the pitch moves a semitone and stays 150 ms', () => {
    const f0 = track([[60, 0.3], [62, 0.3], [null, 0.2]])
    expect(syllableNotes([{ text: 'oh', word: 0, start: 0, lineEnd: 0.8 }], f0).notes.map((n) => n.pitchMidi)).toEqual([60, 62])
    const blip = track([[60, 0.3], [62, 0.08], [60, 0.3], [null, 0.2]])
    expect(syllableNotes([{ text: 'oh', word: 0, start: 0, lineEnd: 0.9 }], blip).notes.map((n) => n.pitchMidi)).toEqual([60])
  })

  it('does not follow a short hop to another voice inside a syllable', () => {
    const f0 = track([[62, 0.4], [50, 0.18], [null, 0.2]])
    expect(syllableNotes([{ text: 'night', word: 0, start: 0, lineEnd: 0.8 }], f0).notes.map((n) => n.pitchMidi)).toEqual([62])
    const first = track([[50, 0.08], [62, 0.5], [null, 0.2]])
    expect(syllableNotes([{ text: 'night', word: 0, start: 0, lineEnd: 0.8 }], first, { split: 0.8, hold: 0.06 }).notes.map((n) => n.pitchMidi)).toEqual([62])
  })
})
