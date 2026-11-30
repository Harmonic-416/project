import { useCallback, useEffect, useRef, useState } from 'react'
import * as Tone from 'tone'
import { countIn } from '../../../audio/metronome/beats.js'
import { createClick } from '../../../audio/metronome/click.js'
import { createAudibleClock, getScoreSeconds, scoreTicks, setScoreSeconds, setTempoRate } from './scoreClock.js'

const NO_BEATS = []
const METRONOME_OFF = { on: false, volume: 0, countIn: false }
// Headroom between the Play tap and the first count-in click.
const COUNT_IN_LEAD_SECONDS = 0.1

/**
 * Drives Tone.Transport playback of a converted MIDI piece and the score's
 * playhead (`sheetMusicRef.current.{glide,setTime,show}`): while playing or
 * counting in, the line follows the audible Transport position every frame
 * (scoreClock.createAudibleClock), so it glides with the music at any tempo
 * and can't drift from it. `playbackSchedule` and `cursorTimestamps` must
 * come from the same score model so the line and the notes share one clock.
 *
 * `minDuration` keeps playback running to the end of the score when the
 * schedule leaves the last notes out (practising with the other parts only).
 *
 * Metronome (F40): `beats` (from the score model) are clicked on the same
 * Transport while `metronome.on`, and with `metronome.countIn` every Play
 * first counts in one bar on the audio clock, then starts the Transport —
 * state is 'counting' until then, so nothing reads the count-in as score time.
 *
 * A passage (practice/vocalPassage.js) bounds play, stop and seek; `play({ countIn: true })`
 * counts in even with the metronome's count-in off, for a start in the middle of the song.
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
  passage = null,
  beats = NO_BEATS,
  metronome = METRONOME_OFF,
  rate = 1,
}) {
  const [state, setState] = useState('idle') // idle | counting | playing | paused | stopped
  const [position, setPosition] = useState(0)
  const [beat, setBeat] = useState(null) // { n, downbeat } for the metronome light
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
    clearTimeout(countInRef.current.timer)
    countInRef.current = null
    countInTokenRef.current += 1
    clickRef.current?.silence()
    const at = getScoreSeconds()
    Tone.Transport.stop() // also cancels the Transport's pending start
    setScoreSeconds(at)
    return true
  }, [])

  // (Re)build the Tone.Part + cursor-advance schedule whenever a new piece loads.
  // Times go in as ticks (scoreTicks), so a rebuild at a slowed tempo still
  // lands every event at its score time.
  useEffect(() => {
    Tone.Transport.stop()
    setScoreSeconds(0)
    setState('idle')
    setPosition(0)
    setBeat(null)

    if (!playbackSchedule.length) return undefined

    const synth = new Tone.PolySynth(Tone.Synth).toDestination()
    // Release tails of consecutive notes sum; -6 dB keeps the mix under 0 dBFS.
    synth.volume.value = -6
    synthRef.current = synth

    // Durations are score seconds; the synth wants wall-clock seconds at the current tempo.
    const part = new Tone.Part((time, event) => {
      synth.triggerAttackRelease(event.pitches, event.duration / rateRef.current, time, event.velocity)
    }, playbackSchedule.map((n) => ({ time: scoreTicks(n.time), pitches: n.pitches, duration: n.duration, velocity: n.velocity ?? 1 })))
    part.start(0)
    partRef.current = part

    const click = createClick()
    click.setVolume(metronomeRef.current.volume)
    clickRef.current = click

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
      if (countInRef.current) clearTimeout(countInRef.current.timer)
      countInRef.current = null
      countInTokenRef.current += 1
      part.dispose()
      synth.dispose()
      click.dispose()
      clickRef.current = null
      scheduledIdsRef.current.forEach((id) => Tone.Transport.clear(id))
      scheduledIdsRef.current = []
      Tone.Transport.stop()
      setScoreSeconds(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackSchedule, cursorTimestamps, beats])

  /** Put the playhead at `time` (score seconds), without touching the Transport. */
  const cursorTo = useCallback((time) => sheetMusicRef.current?.setTime(time), [sheetMusicRef])

  // A passage on repeat ({ start, end, label } in score seconds), on the one
  // Transport: notes, cursor and metronome all wrap together. Cleared when
  // the score itself changes (another song or part).
  const [loop, setLoopState] = useState(null)
  const loopRef = useRef(null)
  const setLoop = useCallback((range) => {
    loopRef.current = range
    setLoopState(range)
    if (!range) {
      Tone.Transport.loop = false
      return
    }
    Tone.Transport.loopStart = scoreTicks(range.start)
    Tone.Transport.loopEnd = scoreTicks(range.end)
    Tone.Transport.loop = true
  }, [])
  // `countIn: true` counts in a bar even with the metronome's count-in off: starting in the
  // middle of a song (a selected passage) needs the beat before the first note.
  const play = useCallback(async ({ repeat = passage?.loop, preview = false, countIn: forceCountIn = false } = {}) => {
    if (!playbackSchedule.length || countInRef.current) return
    await Tone.start()
    // With a passage on repeat, Play starts inside it.
    if (!preview) setLoop(repeat && passage ? passage : null)
    const looped = preview ? loopRef.current : passage
    if (looped) {
      const at = getScoreSeconds()
      if (at < looped.start || at >= looped.end) {
        setScoreSeconds(looped.start)
        cursorTo(looped.start)
        setPosition(looped.start)
      }
    }
    sheetMusicRef.current?.show()
    const lead = metronomeRef.current.countIn || forceCountIn ? countIn(beats, getScoreSeconds()) : null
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
    countInRef.current = { timer, token }
    setState('counting')
  }, [playbackSchedule, sheetMusicRef, beats, flash, cursorTo, passage, setLoop])

  const pause = useCallback(() => {
    if (!cancelCountIn()) Tone.Transport.pause()
    setState('paused')
  }, [cancelCountIn])

  const stop = useCallback(() => {
    cancelCountIn()
    Tone.Transport.stop()
    setLoop(null)
    const start = passage?.start ?? 0
    setScoreSeconds(start)
    cursorTo(start)
    setPosition(start)
    setBeat(null)
    setState('stopped')
  }, [cancelCountIn, cursorTo, passage, setLoop])

  const passageStart = passage?.start ?? 0
  const passageEnd = passage?.end ?? duration
  const seek = useCallback(
    (time) => {
      const clamped = Math.max(passageStart, Math.min(time, passageEnd))
      setScoreSeconds(clamped)
      cursorTo(clamped)
      setPosition(clamped)
    },
    [cursorTo, passageStart, passageEnd],
  )

  // A newly picked passage puts the Transport and the playhead on its first
  // bar while nothing is playing, so the line shows where Play / Sing will
  // start and waits there through the count-in. (Picking stops playback
  // first, but that stop still sees the previous passage.) Declared after the
  // rebuild above, so a passage that arrives with a new score lands too.
  const hasPassage = Boolean(passage)
  useEffect(() => {
    if (!hasPassage || countInRef.current || Tone.Transport.state === 'started') return
    setScoreSeconds(passageStart)
    cursorTo(passageStart)
    setPosition(passageStart)
  }, [hasPassage, passageStart, playbackSchedule, cursorTimestamps, beats, cursorTo])

  useEffect(() => () => setLoop(null), [cursorTimestamps, setLoop])
  useEffect(() => {
    if (!loop) return undefined
    const onLoop = (time) => Tone.getDraw().schedule(() => cursorTo(loop.start), time)
    Tone.Transport.on('loop', onLoop)
    return () => Tone.Transport.off('loop', onLoop)
  }, [loop, cursorTo])

  // The playhead follows the audible Transport from the first count-in click
  // (it waits at the start until the Transport starts) until a pause or stop.
  useEffect(() => {
    if (state !== 'playing' && state !== 'counting') return undefined
    return sheetMusicRef.current?.glide(createAudibleClock())
  }, [state, sheetMusicRef])

  // Drive the position readout (for the scrub bar) while playing.
  useEffect(() => {
    if (state !== 'playing') return undefined
    let raf
    const tick = () => {
      const t = getScoreSeconds()
      if (!loopRef.current && t >= (passage?.end ?? duration)) {
        stop()
        return
      }
      setPosition(t)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [state, duration, passage, stop])

  return { state, position, duration, rate, beat, play, pause, stop, seek, loop, setLoop }
}
