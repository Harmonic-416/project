import { describe, expect, it } from 'vitest'
import {
  beatFloor,
  buildPlayheadMap,
  pageTarget,
  playheadAt,
  revealTarget,
  soundingByStep,
  stepAt,
} from '../src/tabs/vocal/playback/playheadMap.js'

// Two systems of two 4/4 bars at 120 bpm (0.5 s a beat).
// System 1 (top 0–100): bar 1 x 100–300 with quarter notes, bar 2 x 300–500 with a
// half note then a half rest. System 2 (top 200–300): bar 3 x 120–320 with a whole
// note, bar 4 x 320–520 with quarter notes.
const SYS1 = { top: 0, bottom: 100 }
const SYS2 = { top: 200, bottom: 300 }
const anchors = [
  { time: 0, x: 110, end: 300, ...SYS1 },
  { time: 0.5, x: 160, end: 300, ...SYS1 },
  { time: 1, x: 210, end: 300, ...SYS1 },
  { time: 1.5, x: 260, end: 300, ...SYS1 },
  { time: 2, x: 310, end: 500, ...SYS1 }, // half note
  { time: 3, x: 410, end: 500, ...SYS1 }, // half rest
  { time: 4, x: 130, end: 320, ...SYS2 }, // whole note, first stop after the system break
  { time: 6, x: 330, end: 520, ...SYS2 },
  { time: 6.5, x: 380, end: 520, ...SYS2 },
  { time: 7, x: 430, end: 520, ...SYS2 },
  { time: 7.5, x: 480, end: 520, ...SYS2 },
]
const map = buildPlayheadMap(anchors, 8)
const x = (t) => playheadAt(map, t).x

describe('stepAt', () => {
  it('finds the last time at or before, -1 before the first', () => {
    const times = anchors.map((a) => a.time)
    expect(stepAt(times, -0.1)).toBe(-1)
    expect(stepAt(times, 0)).toBe(0)
    expect(stepAt(times, 0.49)).toBe(0)
    expect(stepAt(times, 0.5)).toBe(1)
    expect(stepAt(times, 99)).toBe(anchors.length - 1)
    expect(stepAt([], 1)).toBe(-1)
    expect(stepAt(anchors, 1.2)).toBe(2) // { time } entries as well as numbers
  })
})

describe('playheadAt: gliding within a system', () => {
  it('sits on each notehead at its time', () => {
    anchors.forEach((a) => expect(x(a.time)).toBeCloseTo(a.x))
  })

  it('moves linearly between stops, across bar lines too', () => {
    expect(x(0.25)).toBeCloseTo(135)
    expect(x(1.75)).toBeCloseTo(285) // last quarter of bar 1 into bar 2
  })

  it('keeps gliding through a held note and a rest (no standing still, no jump)', () => {
    // The half note spans 2–3 s and covers 100 px: 1 px every 10 ms.
    expect(x(2.5)).toBeCloseTo(360)
    expect(x(2.99)).toBeCloseTo(409)
    expect(x(3.5)).toBeGreaterThan(x(3.25))
  })

  it('moves at constant speed between two stops, sampled at 60 Hz', () => {
    const speeds = []
    for (let t = 2; t < 2.95; t += 1 / 60) speeds.push(x(t + 1 / 60) - x(t))
    const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length
    speeds.forEach((s) => expect(s).toBeCloseTo(mean, 6))
  })

  it('waits on the first stop before the start (count-in)', () => {
    expect(x(-1)).toBe(110)
    expect(playheadAt(map, -1).top).toBe(0)
  })

  it('runs to the final bar line by the end of the score, then stays', () => {
    expect(x(7.75)).toBeCloseTo(500)
    expect(x(8)).toBeCloseTo(520)
    expect(x(10)).toBeCloseTo(520)
  })

  it('spans the whole system it is on', () => {
    expect(playheadAt(map, 1)).toMatchObject({ top: 0, bottom: 100 })
    expect(playheadAt(map, 5)).toMatchObject({ top: 200, bottom: 300 })
  })

  it('has nothing to show for an empty score', () => {
    expect(playheadAt(buildPlayheadMap([], 0), 1)).toBeNull()
  })
})

describe('playheadAt: system breaks', () => {
  it('runs to the right edge of the last bar of a system, then starts the next system on its first note', () => {
    expect(x(3.5)).toBeCloseTo(455) // half way from the rest (410) to the bar end (500), not towards x 130
    expect(x(3.999)).toBeCloseTo(500, 0)
    expect(playheadAt(map, 3.999).top).toBe(0)
    expect(x(4)).toBe(130)
    expect(playheadAt(map, 4).top).toBe(200)
  })

  it('is monotonic within each system', () => {
    let last = null
    for (let t = 0; t <= 8; t += 0.01) {
      const place = playheadAt(map, t)
      if (last && last.top === place.top) expect(place.x).toBeGreaterThanOrEqual(last.x - 1e-9)
      last = place
    }
  })
})

describe('playheadAt: repeats', () => {
  it('runs to the repeat bar line, then jumps back to the repeated bar', () => {
    // Bar 1 (x 100–300) played twice, then bar 2 (x 300–500).
    const repeated = buildPlayheadMap(
      [
        { time: 0, x: 110, end: 300, ...SYS1 },
        { time: 1, x: 210, end: 300, ...SYS1 },
        { time: 2, x: 110, end: 300, ...SYS1 },
        { time: 3, x: 210, end: 300, ...SYS1 },
        { time: 4, x: 310, end: 500, ...SYS1 },
      ],
      6,
    )
    expect(playheadAt(repeated, 1.5).x).toBeCloseTo(255) // towards the repeat sign at 300
    expect(playheadAt(repeated, 2).x).toBe(110)
    expect(playheadAt(repeated, 3.5).x).toBeCloseTo(260) // the second time through goes on into bar 2
  })
})

describe('buildPlayheadMap', () => {
  it('collapses stops at one place so a multi-bar rest glides instead of waiting and jumping', () => {
    const rests = buildPlayheadMap(
      [
        { time: 0, x: 110, end: 300, ...SYS1 },
        { time: 2, x: 200, end: 300, ...SYS1 }, // a 3-bar rest: one stop per bar, all at x 200
        { time: 4, x: 200, end: 300, ...SYS1 },
        { time: 6, x: 200, end: 300, ...SYS1 },
        { time: 8, x: 320, end: 500, ...SYS1 },
      ],
      10,
    )
    expect(rests.keys.map((k) => k.time)).toEqual([0, 2, 8])
    expect(playheadAt(rests, 5).x).toBeCloseTo(260)
  })

  it('keeps the same x on two systems apart', () => {
    const twoSystems = buildPlayheadMap(
      [
        { time: 0, x: 130, end: 300, ...SYS1 },
        { time: 2, x: 130, end: 300, ...SYS2 },
      ],
      4,
    )
    expect(twoSystems.keys).toHaveLength(2)
  })

  it('handles a pickup bar: the line starts on the pickup note', () => {
    // A one-beat pickup at x 90 (its bar 80–120), then bar 1 from 0.5 s.
    const pickup = buildPlayheadMap(
      [
        { time: 0, x: 95, end: 120, ...SYS1 },
        { time: 0.5, x: 135, end: 330, ...SYS1 },
        { time: 1, x: 185, end: 330, ...SYS1 },
      ],
      2.5,
    )
    expect(playheadAt(pickup, 0).x).toBe(95)
    expect(playheadAt(pickup, 0.25).x).toBeCloseTo(115)
  })
})

describe('tempo', () => {
  it('follows a tempo change written in the score: the stops carry it in their times', () => {
    // Bar 1 at 120 bpm (0.5 s a beat), bar 2 at 60 bpm (1 s a beat), 50 px a beat in both.
    const slower = buildPlayheadMap(
      [
        { time: 0, x: 100, end: 300, ...SYS1 },
        { time: 0.5, x: 150, end: 300, ...SYS1 },
        { time: 1, x: 200, end: 300, ...SYS1 },
        { time: 1.5, x: 250, end: 300, ...SYS1 },
        { time: 2, x: 300, end: 500, ...SYS1 },
        { time: 3, x: 350, end: 500, ...SYS1 },
      ],
      4,
    )
    const speed = (t) => (playheadAt(slower, t + 0.01).x - playheadAt(slower, t).x) / 0.01
    expect(speed(0.7)).toBeCloseTo(100) // px a second
    expect(speed(2.3)).toBeCloseTo(50)
  })

  it('follows the playback-speed control: score time comes off the Transport, so half speed is half the px a second', () => {
    // At rate r, t wall seconds after starting at score time s the Transport reads s + r·t.
    const lineAt = (start, rate, wall) => x(start + rate * wall)
    expect(lineAt(0, 0.5, 1)).toBeCloseTo(x(0.5))
    expect(lineAt(0, 0.5, 1)).toBeCloseTo(160)
    const fullSpeed = lineAt(0, 1, 0.2) - lineAt(0, 1, 0)
    const halfSpeed = lineAt(0, 0.5, 0.2) - lineAt(0, 0.5, 0)
    expect(halfSpeed).toBeCloseTo(fullSpeed / 2)
  })
})

describe('a practice passage on repeat', () => {
  // Bars 2–3 on loop: the Transport wraps score time from 4 back to 2.
  const passage = { start: 2, end: 6 }
  const wrapped = (elapsed) => passage.start + (elapsed % (passage.end - passage.start))

  it('wraps the line back to the passage start when the Transport wraps', () => {
    expect(x(wrapped(0))).toBe(310)
    expect(x(wrapped(3.99))).toBeGreaterThan(300) // the end of the passage, on system 2
    expect(playheadAt(map, wrapped(3.99)).top).toBe(200)
    expect(x(wrapped(4))).toBe(310) // first beat of the second lap
    expect(playheadAt(map, wrapped(4)).top).toBe(0)
  })

  it('glides monotonically within each system of each lap', () => {
    let last = null
    for (let elapsed = 0; elapsed < 8; elapsed += 1 / 60) {
      const place = playheadAt(map, wrapped(elapsed))
      const lapStart = last && wrapped(elapsed) < wrapped(elapsed - 1 / 60)
      if (last && !lapStart && last.top === place.top) expect(place.x).toBeGreaterThanOrEqual(last.x - 1e-9)
      last = place
    }
  })
})

describe('beatFloor (prefers-reduced-motion)', () => {
  const beats = [0, 0.5, 1, 1.5].map((time) => ({ time }))

  it('holds the time to the beat it is in', () => {
    expect(beatFloor(beats, 0.74)).toBe(0.5)
    expect(beatFloor(beats, 1)).toBe(1)
    expect(beatFloor(beats, 9)).toBe(1.5)
    expect(beatFloor(beats, -0.2)).toBe(-0.2) // before the first beat: the count-in, unchanged
    expect(beatFloor([], 0.3)).toBe(0.3)
  })

  it('steps the line once a beat', () => {
    expect(x(beatFloor(beats, 0.74))).toBe(x(0.5))
    expect(x(beatFloor(beats, 0.99))).toBe(x(0.5))
  })
})

describe('soundingByStep (the note cue)', () => {
  it('lists the notes sounding at each stop, held notes included', () => {
    const times = [0, 0.5, 1, 1.5]
    const notes = [
      { time: 0, duration: 1, step: 0 }, // held over two stops
      { time: 0.5, duration: 0.5, step: 1 },
      { time: 1, duration: 0.5, step: 2 },
    ]
    expect(soundingByStep(notes, times)).toEqual([[0], [0, 1], [2], []])
  })
})

describe('follow-scroll', () => {
  it('pages sideways once the line passes the turn point, putting it near the left', () => {
    expect(pageTarget(500, 0, 1000, 4000)).toBeNull()
    expect(pageTarget(820, 0, 1000, 4000)).toBeCloseTo(620)
    expect(pageTarget(3900, 0, 1000, 4000)).toBe(3000) // never past the end
    expect(pageTarget(100, 2000, 1000, 4000)).toBe(0) // out of view on the left (a loop, a seek back)
  })

  it('brings a system into view when it is off screen', () => {
    expect(revealTarget(20, 120, 0, 400, 1000)).toBeNull()
    expect(revealTarget(500, 600, 0, 400, 1000)).toBe(488)
    expect(revealTarget(900, 990, 0, 400, 1000)).toBe(600)
  })
})
