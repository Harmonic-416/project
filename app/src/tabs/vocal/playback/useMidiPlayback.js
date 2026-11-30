import { useCallback, useEffect, useRef, useState } from 'react'
import * as Tone from 'tone'
import { countIn } from '../../../audio/metronome/beats.js'
import { createClick } from '../../../audio/metronome/click.js'
import { getHeardScoreSeconds, getScoreSeconds, scoreTicks, setScoreSeconds, setTempoRate, stopTransport } from './scoreClock.js'

const NO_BEATS = []
const METRONOME_OFF = { on: false, volume: 0, countIn: false }
// How long playback runs on past a range's end (setStart's `until`) before it
// stops, so the last note rings out and a mic alongside hears the singer finish it.
const RANGE_TAIL_SECONDS = 0.25
// Headroom between the Play tap and the first count-in click.
const COUNT_IN_LEAD_SECONDS = 0.1

/**
 * Drives Tone.Transport playback of a converted MIDI piece and keeps the
 * score's playhead with it: while playing, the viewer's line glides along
 * the Transport's clock (`sheetMusicRef.current.glide`, see
 * SheetMusicViewer.jsx), and seek / stop / a start point place it with
 * `setTime`. `playbackSchedule` and `cursorTimestamps` must come from the
 * same rendered score so the two can't drift apart.
 *
 * `minDuration` keeps playback running to the end of the score when the
 * schedule leaves the last notes out (practising with the other parts only).
 *
 * Metronome (F40): `beats` (from the score model) are clicked on the same
 * Transport while `metronome.on`, and with `metronome.countIn` every Play
 * first counts in one bar on the audio clock, then starts the Transport —
 * state is 'counting' until then, so nothing reads the count-in as score time.
 *
 * Start point: `setStart(time)` (a click on a note) moves the playhead there and
 * makes it where Play begins and where Stop returns to, until `clearStart()` /
 * `setStart(0)`; `start` is that time in score seconds (0 = the beginning).
 * `setStart(time, until)` makes it a range (the replay library's spots): no
 * note starting at or after `until` sounds and playback stops just past it,
 * back at `time`. `end` is that time, or null without one; any other
 * `setStart` / `clearStart` drops it. `play({ countIn: true })` counts in
 * even with the metronome's count-in off (re-recording a spot mid-song).
 *
 * Tempo (F37): `rate` (0.5–1) scales the Transport's bpm, so notes, cursor
 * and clicks slow down together while every time in and out of this hook
 * (position, duration, seek) stays in score seconds (see scoreClock.js).
 */
export function useMidiPlayback({
  playbackSchedule,
  cursorTimestamps,
  sheetMusicRef,
  minDuration = 0,
  beats = NO_BEATS,
  metronome = METRONOME_OFF,
  rate = 1,
}) {
  const [state, setState] = useState('idle') // idle | counting | playing | paused | stopped
  const [position, setPosition] = useState(0)
  const [beat, setBeat] = useState(null) // { n, downbeat } for the metronome light
  const [start, setStartState] = useState(0) // where Play begins and Stop returns to (score seconds)
  const startRef = useRef(0)
  const [end, setEndState] = useState(null) // where a range stops (score seconds), or null
  const untilRef = useRef(null)
  const partRef = useRef(null)
  const synthRef = useRef(null)
  const clickRef = useRef(null)
  const scheduledIdsRef = useRef([])
  const metronomeRef = useRef(metronome)
  const rateRef = useRef(rate)
  const countInRef = useRef(null) // { timer, token } while counting in
  const countInTokenRef = useRef(0)

  const duration = Math.max(minDuration, ...playbackSchedule.map((n) => n.time + n.duration))

  const flash = useCallback((downbeat) => setBeat((b) => ({ n: (b?.n ?? 0) + 1, downbeat })), [])

  useEffect(() => {
    metronomeRef.current = metronome
    clickRef.current?.setVolume(metronome.volume)
  }, [metronome])

  // Applies live, mid-song too: the Transport keeps its tick position across bpm changes.
  useEffect(() => {
    rateRef.current = rate
    setTempoRate(rate)
  }, [rate])

  useEffect(() => () => setTempoRate(1), [])

  /** Abandon a count-in in progress, leaving the Transport where it was. True if there was one. */
  const cancelCountIn = useCallback(() => {
    if (!countInRef.current) return false
    const { startAt } = countInRef.current
    clearTimeout(countInRef.current.timer)
    countInRef.current = null
    countInTokenRef.current += 1
    clickRef.current?.silence()
    const at = getScoreSeconds()
    stopTransport(startAt) // also cancels the Transport's pending start
    setScoreSeconds(at)
    return true
  }, [])

  // (Re)build the Tone.Part + cursor-advance schedule whenever a new piece loads.
  // Times go in as ticks (scoreTicks), so a rebuild at a slowed tempo still
  // lands every event at its score time.
  useEffect(() => {
    stopTransport()
    setScoreSeconds(0)
    setState('idle')
    setPosition(0)
    setBeat(null)
    startRef.current = 0
    setStartState(0)
    untilRef.current = null
    setEndState(null)

    if (!playbackSchedule.length) return undefined

    const synth = new Tone.PolySynth(Tone.Synth).toDestination()
    // Release tails of consecutive notes sum; -6 dB keeps the mix under 0 dBFS.
    synth.volume.value = -6
    synthRef.current = synth

    // Durations are score seconds; the synth wants wall-clock seconds at the current tempo.
    const part = new Tone.Part((time, event) => {
      if (untilRef.current !== null && event.at >= untilRef.current - 1e-6) return
      synth.triggerAttackRelease(event.pitches, event.duration / rateRef.current, time)
    }, playbackSchedule.map((n) => ({ time: scoreTicks(n.time), at: n.time, pitches: n.pitches, duration: n.duration })))
    part.start(0)
    partRef.current = part

    const click = createClick()
    click.setVolume(metronomeRef.current.volume)
    clickRef.current = click

    // (The playhead isn't scheduled here: it follows the clock, see the glide effect below.)
    // Every beat is scheduled; whether it clicks is read at play time, so
    // turning the metronome on or off never rebuilds (or stops) playback.
    const beatIds = beats.map((b) =>
      Tone.Transport.schedule((time) => {
        if (!metronomeRef.current.on) return
        click.trigger(time, b.downbeat)
        Tone.getDraw().schedule(() => flash(b.downbeat), time)
      }, scoreTicks(b.time)),
    )
    scheduledIdsRef.current = beatIds

    sheetMusicRef.current?.reset()

    return () => {
      const pendingStartAt = countInRef.current?.startAt ?? null
      if (countInRef.current) clearTimeout(countInRef.current.timer)
      countInRef.current = null
      countInTokenRef.current += 1
      part.dispose()
      synth.dispose()
      click.dispose()
      clickRef.current = null
      scheduledIdsRef.current.forEach((id) => Tone.Transport.clear(id))
      scheduledIdsRef.current = []
      stopTransport(pendingStartAt)
      setScoreSeconds(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackSchedule, cursorTimestamps, beats])

  const play = useCallback(async (options) => {
    if (!playbackSchedule.length || countInRef.current) return
    await Tone.start()
    sheetMusicRef.current?.show()
    const lead = metronomeRef.current.countIn || options?.countIn === true ? countIn(beats, getScoreSeconds()) : null
    if (!lead || !clickRef.current) {
      Tone.Transport.start()
      setState('playing')
      return
    }
    // One bar of clicks on the audio clock, then the Transport starts on
    // the beat after the last one; until then Transport.state isn't
    // 'started', so mic panels drop anything heard during the count-in.
    const click = clickRef.current
    const token = countInTokenRef.current + 1
    countInTokenRef.current = token
    const interval = lead.interval / rateRef.current // score seconds → wall seconds at this tempo
    const first = Tone.now() + COUNT_IN_LEAD_SECONDS
    for (let i = 0; i < lead.count; i += 1) {
      const time = first + i * interval
      click.trigger(time, i === 0)
      Tone.getDraw().schedule(() => {
        if (countInTokenRef.current === token) flash(i === 0)
      }, time)
    }
    const startAt = first + lead.count * interval
    Tone.Transport.start(startAt)
    const timer = setTimeout(() => {
      if (countInRef.current?.token !== token) return
      countInRef.current = null
      setState('playing')
    }, (startAt - Tone.now()) * 1000)
    countInRef.current = { timer, token, startAt }
    setState('counting')
  }, [playbackSchedule, sheetMusicRef, beats, flash])

  const pause = useCallback(() => {
    if (!cancelCountIn()) Tone.Transport.pause()
    setState('paused')
  }, [cancelCountIn])

  /** Put the clock and the playhead at `time` (score seconds). */
  const seek = useCallback(
    (time) => {
      const clamped = Math.max(0, Math.min(time, duration))
      setScoreSeconds(clamped)
      const viewer = sheetMusicRef.current
      if (viewer?.setTime) viewer.setTime(clamped)
      else viewer?.goToStep(Math.max(0, cursorTimestamps.filter((t) => t <= clamped + 1e-6).length - 1))
      setPosition(clamped)
    },
    [cursorTimestamps, duration, sheetMusicRef],
  )

  const stop = useCallback(() => {
    cancelCountIn()
    stopTransport()
    seek(startRef.current)
    setBeat(null)
    setState('stopped')
  }, [cancelCountIn, seek])

  /** Start from `time` from now on: the playhead goes there, and Stop comes back to it. */
  const setStart = useCallback(
    (time, until = null) => {
      startRef.current = time
      setStartState(time)
      untilRef.current = until
      setEndState(until)
      seek(time)
    },
    [seek],
  )

  /** Forget the start point without moving the playhead (another mode is about to place it). */
  const clearStart = useCallback(() => {
    startRef.current = 0
    setStartState(0)
    untilRef.current = null
    setEndState(null)
  }, [])

  // The playhead glides with the heard clock while playing (not while counting in:
  // it waits on the first note). On pause it stays exactly where the music stopped.
  useEffect(() => {
    if (state !== 'playing') return undefined
    const viewer = sheetMusicRef.current
    const release = viewer?.glide?.(getHeardScoreSeconds)
    return () => {
      release?.()
      viewer?.setTime?.(getScoreSeconds())
    }
  }, [state, sheetMusicRef])

  // Drive the position readout (for the scrub bar) while playing.
  useEffect(() => {
    if (state !== 'playing') return undefined
    let raf
    const tick = () => {
      const t = getScoreSeconds()
      if (t >= duration || (untilRef.current !== null && t >= untilRef.current + RANGE_TAIL_SECONDS)) {
        stop()
        return
      }
      setPosition(t)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [state, duration, stop])

  return { state, position, duration, rate, beat, start, end, play, pause, stop, seek, setStart, clearStart }
}
