// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as Tone from 'tone'
import { useMidiPlayback } from '../src/tabs/vocal/playback/useMidiPlayback.js'
import { scoreTicks } from '../src/tabs/vocal/playback/scoreClock.js'
import { passageNotes, vocalPassage } from '../src/tabs/vocal/practice/vocalPassage.js'

vi.mock('tone', () => ({
  Transport: {
    now: () => 0, getTicksAtTime() { return this.ticks }, PPQ: 192, ticks: 0, bpm: { value: 120 }, start: vi.fn(), stop: vi.fn(), pause: vi.fn(),
    schedule: vi.fn(), clear: vi.fn(), on: vi.fn(), off: vi.fn(),
  },
  start: vi.fn(),
  Synth: class {},
  PolySynth: class {
    volume = { value: 0 }
    toDestination() { return this }
    dispose() {}
  },
  Part: class { start() {} dispose() {} },
}))
vi.mock('../src/audio/metronome/click.js', () => ({
  createClick: () => ({ setVolume() {}, dispose() {} }),
}))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('keeps Vocal bars through mode changes and a review preview, then retries the same bounds once', async () => {
  let frame
  vi.stubGlobal('requestAnimationFrame', (callback) => { frame = callback; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const bars = [{ number: 4, time: 0 }, { number: 5, time: 2 }, { number: 6, time: 4 }, { number: 7, time: 6 }]
  const passage = vocalPassage(bars, { first: 5, last: 6, loop: true }, 8)
  const notes = bars.map(({ time }) => ({ time, duration: 0.5, pitches: [60] }))
  const cursor = bars.map(({ time }) => time)
  const sheetMusicRef = { current: null }
  const { result, rerender } = renderHook(({ mode }) => useMidiPlayback({
    playbackSchedule: notes, cursorTimestamps: cursor, sheetMusicRef,
    minDuration: 8, passage: mode === 'wait' ? null : passage,
  }), { initialProps: { mode: 'listen' } })

  await act(() => result.current.play())
  expect(Tone.Transport.ticks).toBe(Number.parseInt(scoreTicks(2), 10))
  expect(Tone.Transport.loop).toBe(true)
  act(() => result.current.stop())
  rerender({ mode: 'wait' })
  expect(passageNotes(notes, passage).map(({ time }) => time)).toEqual([2, 4])
  rerender({ mode: 'trouble' })
  await act(() => result.current.play({ repeat: false }))
  expect(Tone.Transport.loop).toBe(false)
  act(() => result.current.stop())

  rerender({ mode: 'listen' })
  act(() => result.current.setLoop({ start: 0, end: 2, label: 'Review bar 4' }))
  await act(() => result.current.play({ preview: true }))
  expect(result.current.position).toBe(0)
  act(() => result.current.stop())
  await act(() => result.current.play({ repeat: false }))
  expect(result.current.position).toBe(2)
  expect(Tone.Transport.loop).toBe(false)
  act(() => result.current.seek(8))
  expect(result.current.position).toBe(6)
  act(() => frame())
  expect(result.current.state).toBe('stopped')
  expect(result.current.position).toBe(2)
})

it('maps pickup and final bars using their score boundaries and rejects unavailable bars', () => {
  const bars = [{ number: 0, time: 0 }, { number: 1, time: 0.5 }, { number: 2, time: 2.5 }]
  expect(vocalPassage(bars, { first: 0, last: 0 }, 4.5)).toMatchObject({ start: 0, end: 0.5 })
  expect(vocalPassage(bars, { first: 2, last: 2 }, 4.5)).toMatchObject({ start: 2.5, end: 4.5 })
  expect(vocalPassage(bars, { first: 2, last: 4 }, 4.5)).toBeNull()
})
it('puts the Transport and the playhead on a newly picked passage while stopped, even one the stop before it did not know', () => {
  const bars = [{ number: 1, time: 0 }, { number: 2, time: 2 }, { number: 3, time: 4 }, { number: 4, time: 6 }]
  const notes = bars.map(({ time }) => ({ time, duration: 0.5, pitches: [60] }))
  const cursor = bars.map(({ time }) => time)
  const setTime = vi.fn()
  const sheetMusicRef = { current: { setTime, reset() {}, show() {}, glide: () => () => {} } }
  const props = (selection) => ({
    playbackSchedule: notes, cursorTimestamps: cursor, sheetMusicRef,
    minDuration: 8, passage: vocalPassage(bars, selection, 8),
  })
  const { result, rerender } = renderHook((p) => useMidiPlayback(p), { initialProps: props({ first: 3, last: 4 }) })
  expect(Tone.Transport.ticks).toBe(Number.parseInt(scoreTicks(4), 10))
  expect(setTime).toHaveBeenLastCalledWith(4)
  // Picking bars 2–4 stops first (with the old passage: back to bar 3), then lands on bar 2.
  act(() => result.current.stop())
  rerender(props({ first: 2, last: 4 }))
  expect(Tone.Transport.ticks).toBe(Number.parseInt(scoreTicks(2), 10))
  expect(setTime).toHaveBeenLastCalledWith(2)
  expect(result.current.position).toBe(2)
  // Clearing the selection leaves the line where it is.
  setTime.mockClear()
  rerender(props(null))
  expect(setTime).not.toHaveBeenCalled()
  expect(Tone.Transport.ticks).toBe(Number.parseInt(scoreTicks(2), 10))
})
