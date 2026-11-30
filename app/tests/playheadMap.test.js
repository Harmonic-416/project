import { describe, expect, it } from 'vitest'
import {
  buildPlayheadMap,
  neighbourOnset,
  partAtY,
  playheadX,
  soundingByStep,
  stepAt,
  stepAtX,
} from '../src/tabs/vocal/playback/playheadMap.js'

// Two bars of 4/4 at 120 bpm (0.5 s a beat), a quarter note on each beat.
// Bar 1 spans x 100–300, bar 2 x 300–500; each note sits 50 px after the last.
const steps = [
  { time: 0, x: 110, end: 300 },
  { time: 0.5, x: 160, end: 300 },
  { time: 1, x: 210, end: 300 },
  { time: 1.5, x: 260, end: 300 },
  { time: 2, x: 310, end: 500 },
  { time: 2.5, x: 360, end: 500 },
  { time: 3, x: 410, end: 500 },
  { time: 3.5, x: 460, end: 500 },
]
const map = buildPlayheadMap(steps, 4)

describe('stepAt', () => {
  it('finds the last time at or before, -1 before the first', () => {
    const times = steps.map((s) => s.time)
    expect(stepAt(times, -0.1)).toBe(-1)
    expect(stepAt(times, 0)).toBe(0)
    expect(stepAt(times, 0.49)).toBe(0)
    expect(stepAt(times, 0.5)).toBe(1)
    expect(stepAt(times, 99)).toBe(7)
    expect(stepAt([], 1)).toBe(-1)
  })

  it('reads { time } entries as well as plain numbers', () => {
    expect(stepAt(steps, 1.2)).toBe(2)
  })
})

describe('playheadX', () => {
  it('sits on each stop at its time', () => {
    steps.forEach((s) => expect(playheadX(map, s.time)).toBeCloseTo(s.x))
  })

  it('moves linearly between stops (continuous, not stepping)', () => {
    expect(playheadX(map, 0.25)).toBeCloseTo(135)
    expect(playheadX(map, 1.75)).toBeCloseTo(285) // across the bar line
    expect(playheadX(map, 1.9)).toBeGreaterThan(playheadX(map, 1.8))
  })

  it('runs to the final bar line by the end of the score, then stays', () => {
    expect(playheadX(map, 3.75)).toBeCloseTo(480)
    expect(playheadX(map, 4)).toBeCloseTo(500)
    expect(playheadX(map, 10)).toBeCloseTo(500)
  })

  it('waits on the first stop before the start (count-in)', () => {
    expect(playheadX(map, -1)).toBe(110)
  })

  it('holds at each stop with reduced motion', () => {
    expect(playheadX(map, 0.25, { stepped: true })).toBe(110)
    expect(playheadX(map, 0.75, { stepped: true })).toBe(160)
  })

  it('has no position for a score with no stops', () => {
    expect(playheadX(buildPlayheadMap([], 0), 1)).toBeNull()
  })

  it('keeps tempo changes: a slower bar takes longer to cross', () => {
    // Bar 2 at half the tempo: its beats are 1 s apart.
    const slow = buildPlayheadMap(
      [
        { time: 0, x: 0, end: 100 },
        { time: 1, x: 100, end: 200 },
        { time: 3, x: 200, end: 300 },
      ],
      5,
    )
    expect(playheadX(slow, 0.5)).toBeCloseTo(50)
    expect(playheadX(slow, 2)).toBeCloseTo(150)
    expect(playheadX(slow, 4)).toBeCloseTo(250)
  })

  it('glides through a multi-bar rest drawn at one x instead of stalling', () => {
    // Three stops OSMD drew at the same place (one multirest box), then the next bar.
    const rest = buildPlayheadMap(
      [
        { time: 0, x: 100, end: 400 },
        { time: 2, x: 100, end: 400 },
        { time: 4, x: 100, end: 400 },
        { time: 6, x: 400, end: 500 },
      ],
      7,
    )
    expect(rest.keys).toHaveLength(2)
    expect(playheadX(rest, 3)).toBeCloseTo(250)
  })

  it('runs to the repeat bar line before a jump back, then starts over there', () => {
    // Bar 1 (x 0–200) played twice: |: two half notes :|
    const repeat = buildPlayheadMap(
      [
        { time: 0, x: 10, end: 200 },
        { time: 1, x: 110, end: 200 },
        { time: 2, x: 10, end: 200 },
        { time: 3, x: 110, end: 200 },
      ],
      4,
    )
    expect(playheadX(repeat, 1.5)).toBeCloseTo(155) // heading for the bar line, not back to 10
    expect(playheadX(repeat, 1.999)).toBeLessThanOrEqual(200)
    expect(playheadX(repeat, 2)).toBeCloseTo(10)
    expect(playheadX(repeat, 2.5)).toBeCloseTo(60)
  })
})

describe('stepAtX', () => {
  it('picks the last stop at or left of a click', () => {
    expect(stepAtX(steps, 115)).toBe(0)
    expect(stepAtX(steps, 159)).toBe(0)
    expect(stepAtX(steps, 160)).toBe(1)
    expect(stepAtX(steps, 499)).toBe(7)
  })

  it('takes the first pass through repeated bars', () => {
    const repeated = [
      { time: 0, x: 10, end: 200 },
      { time: 1, x: 110, end: 200 },
      { time: 2, x: 10, end: 200 },
      { time: 3, x: 110, end: 200 },
      { time: 4, x: 210, end: 400 },
    ]
    expect(stepAtX(repeated, 120)).toBe(1)
    expect(stepAtX(repeated, 250)).toBe(4) // only the second run reaches bar 2
  })

  it('falls back to the first stop left of the music, and -1 with none', () => {
    expect(stepAtX(steps, 20)).toBe(0)
    expect(stepAtX([], 20)).toBe(-1)
  })
})

describe('partAtY (which part was clicked)', () => {
  // Rendered order: the practised part on top, then two others.
  const staves = [
    { partIndex: 0, top: 40, bottom: 76 },
    { partIndex: 1, top: 140, bottom: 176 },
    { partIndex: 2, top: 240, bottom: 276 },
  ]

  it('finds the staff under the click', () => {
    expect(partAtY(staves, 50)).toBe(0)
    expect(partAtY(staves, 150)).toBe(1)
    expect(partAtY(staves, 276)).toBe(2)
  })

  it('gives a click between staves to the nearer one', () => {
    expect(partAtY(staves, 100)).toBe(0)
    expect(partAtY(staves, 120)).toBe(1)
  })

  it('ignores clicks well clear of every staff', () => {
    expect(partAtY(staves, 20)).toBe(0) // within the margin above (ledger lines, lyrics)
    expect(partAtY(staves, 10)).toBe(-1)
    expect(partAtY(staves, -50)).toBe(-1)
    expect(partAtY(staves, 400)).toBe(-1)
    expect(partAtY([], 10)).toBe(-1)
  })

  it('maps a two-staff part (piano) to one part', () => {
    const piano = [
      { partIndex: 0, top: 40, bottom: 76 },
      { partIndex: 0, top: 120, bottom: 156 },
    ]
    expect(partAtY(piano, 130)).toBe(0)
  })
})

describe('soundingByStep', () => {
  it('lists the notes sounding at each stop, held notes included', () => {
    const times = [0, 0.5, 1, 1.5]
    const notes = [
      { time: 0, duration: 1, step: 0 }, // a half note over the first two stops
      { time: 0.5, duration: 0.5, step: 1 },
      { time: 1, duration: 1, step: 2 },
    ]
    expect(soundingByStep(notes, times)).toEqual([[0], [0, 1], [2], [2]])
  })
})

describe('neighbourOnset (arrow keys)', () => {
  const onsets = [0, 0.5, 1.5, 2]
  it('steps to the next and previous onset', () => {
    expect(neighbourOnset(onsets, 0.5, 1)).toBe(1.5)
    expect(neighbourOnset(onsets, 0.5, -1)).toBe(0)
    expect(neighbourOnset(onsets, 1, 1)).toBe(1.5) // from between notes
    expect(neighbourOnset(onsets, 1, -1)).toBe(0.5)
  })

  it('stays at the last and returns to the beginning from the first', () => {
    expect(neighbourOnset(onsets, 2, 1)).toBe(2)
    expect(neighbourOnset(onsets, 0, -1)).toBe(0)
  })
})
