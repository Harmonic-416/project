import { useCallback, useEffect, useRef, useState } from 'react'
import * as Tone from 'tone'
import { barAt } from '../notation/scoreModel.js'
import { getScoreSeconds } from './scoreClock.js'
import { loadFullScoreModel } from './fullScoreModel.js'
import { audibleForScoreClick, auditionLabel, auditionNotes, partsMissingFrom, toggleAudible } from './audition.js'

// Notes are handed to the synth this far (audio-clock seconds) ahead of time.
const HORIZON_SECONDS = 0.3
const TICK_MS = 25
const LEAD_SECONDS = 0.06
// A plain click sounds the note this long at most (MuseScore-style feedback).
const BLIP_SECONDS = 0.6

/**
 * Auditioning parts, MuseScore style (see audition.js for the rules): hear a
 * part — or several — from a spot without touching what you practise or the
 * main playback's position and start point. Plays on the audio clock with
 * its own synth (not the Transport, which belongs to useMidiPlayback), and
 * glides the score's playhead along; when it ends the playhead goes back to
 * where the main playback is.
 *
 *   auditionScore(target)  a shift-click / long press on the score
 *                          (SheetMusicViewer's onAudition target)
 *   auditionPart(partId)   a shift-click / long press on a part's tab:
 *                          toggles it in or out of what's playing
 *   blip(noteIndex)        sound one note briefly (a plain click on it)
 *   stop()                 Esc does this too
 *
 * `busy` (main playback playing or counting in) ends an audition and keeps
 * new ones from starting; `rate` is the tempo (0.5–1), applied live.
 * Parts the viewer isn't showing come from the whole score (`sourceXml`),
 * rendered off screen the first time one is asked for.
 */
export function useAudition({ sheetMusicRef, scoreModel, parts, sourceXml, rate = 1, busy = false }) {
  const [audition, setAudition] = useState(null) // { audible, from, loading, error }
  const runRef = useRef(null) // the run in progress: { token, synth, timer, release, ... }
  const tokenRef = useRef(null)
  const rateRef = useRef(rate)
  const blipSynthRef = useRef(null)
  const auditionRef = useRef(null)
  auditionRef.current = audition
  const order = parts.map((p) => p.id)

  const now = () => Tone.getContext().currentTime

  /** Score time of the run at audio-clock time `at` (score seconds), never before its start. */
  const clockOf = (run, at = now()) => run.from + Math.max(0, at - run.t0) * rateRef.current
  const audioTimeOf = (run, scoreTime) => run.t0 + (scoreTime - run.from) / rateRef.current

  const endRun = useCallback(() => {
    const run = runRef.current
    if (!run) return
    runRef.current = null
    clearInterval(run.timer)
    run.release?.()
    const { synth } = run
    synth.releaseAll()
    synth.volume.rampTo(-60, 0.08)
    setTimeout(() => synth.dispose(), 200)
  }, [])

  const stop = useCallback(() => {
    tokenRef.current = null
    const hadRun = Boolean(runRef.current)
    endRun()
    setAudition(null)
    // The playhead goes back to the main playback's spot (unless that's playing and already has it).
    if (hadRun && Tone.Transport.state !== 'started') sheetMusicRef.current?.setTime?.(getScoreSeconds())
  }, [endRun, sheetMusicRef])

  /** Play `audible` from score time `from`, replacing whatever audition was running. */
  const begin = useCallback(
    async (audible, from) => {
      if (!scoreModel || busy) return
      if (!audible.length) {
        stop()
        return
      }
      const token = {}
      tokenRef.current = token
      endRun()
      const missing = partsMissingFrom(scoreModel, audible)
      setAudition({ audible, from, loading: missing.length > 0, error: null })
      let source = scoreModel
      try {
        if (missing.length) source = await loadFullScoreModel(sourceXml)
        await Tone.start()
      } catch (err) {
        console.error(err)
        if (tokenRef.current === token) setAudition({ audible, from, loading: false, error: 'Couldn’t load that part.' })
        return
      }
      if (tokenRef.current !== token) return
      const notes = auditionNotes(source.notes, source.partIds, audible, from)
      const scoreEnd = notes.reduce((max, n) => Math.max(max, n.time + n.duration), from)

      const synth = new Tone.PolySynth(Tone.Synth, { maxPolyphony: 64 }).toDestination()
      synth.volume.value = audible.length > 2 ? -10 : -7
      const run = { token, synth, notes, index: 0, from, t0: now() + LEAD_SECONDS, timer: 0, release: null }
      runRef.current = run
      run.release = sheetMusicRef.current?.glide?.(() => clockOf(run)) ?? null
      const tick = () => {
        if (runRef.current !== run) return
        const at = now()
        const horizon = at + HORIZON_SECONDS
        while (run.index < run.notes.length) {
          const note = run.notes[run.index]
          const when = audioTimeOf(run, note.time)
          if (when > horizon) break
          if (when >= at - 0.02) {
            synth.triggerAttackRelease(note.frequency, note.duration / rateRef.current, Math.max(when, at))
          }
          run.index += 1
        }
        if (run.index >= run.notes.length && at > audioTimeOf(run, scoreEnd) + 0.3) stop()
      }
      run.timer = setInterval(tick, TICK_MS)
      tick()
      setAudition({ audible, from, loading: false, error: null })
    },
    // clockOf / audioTimeOf / now only read refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoreModel, busy, sourceXml, endRun, stop, sheetMusicRef],
  )

  /** Where an audition change starts from: the running audition's spot, else the main playhead's. */
  const currentSpot = () => (runRef.current ? clockOf(runRef.current) : (auditionRef.current?.from ?? getScoreSeconds()))

  const auditionScore = useCallback(
    (target) => {
      if (!scoreModel || busy || !target) return
      let partIndex
      let from
      if (target.noteIndex != null) {
        const note = scoreModel.notes[target.noteIndex]
        if (!note) return
        partIndex = note.partIndex
        from = note.time
      } else {
        partIndex = target.partIndex
        from = scoreModel.cursorTimestamps[target.step] ?? 0
      }
      const partId = scoreModel.partIds?.[partIndex]
      if (!partId) return
      begin(audibleForScoreClick(auditionRef.current?.audible ?? [], partId, order), from)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoreModel, busy, begin, order.join('\u0000')],
  )

  const auditionPart = useCallback(
    (partId) => {
      if (!scoreModel || busy) return
      const audible = toggleAudible(auditionRef.current?.audible ?? [], partId, order)
      begin(audible, currentSpot())
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoreModel, busy, begin, order.join('\u0000')],
  )

  const blip = useCallback(
    async (noteIndex) => {
      const note = scoreModel?.notes[noteIndex]
      if (!note || busy) return
      await Tone.start()
      if (!blipSynthRef.current) {
        blipSynthRef.current = new Tone.PolySynth(Tone.Synth).toDestination()
        blipSynthRef.current.volume.value = -8
      }
      blipSynthRef.current.triggerAttackRelease(note.frequency, Math.min(BLIP_SECONDS, note.duration / rateRef.current))
    },
    [scoreModel, busy],
  )

  // A tempo change mid-audition: re-anchor the clock where it is, so neither sound nor playhead jumps.
  useEffect(() => {
    const run = runRef.current
    if (run && rateRef.current !== rate) {
      const at = Math.max(now(), run.t0)
      run.from = clockOf(run, at)
      run.t0 = at
    }
    rateRef.current = rate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rate])

  // Main playback starting, a new score, or leaving: the audition ends.
  useEffect(() => {
    if (busy && auditionRef.current) stop()
  }, [busy, stop])
  useEffect(() => () => stop(), [scoreModel, stop])
  useEffect(
    () => () => {
      blipSynthRef.current?.dispose()
      blipSynthRef.current = null
    },
    [],
  )

  // Esc ends it, as in MuseScore.
  const active = Boolean(audition)
  useEffect(() => {
    if (!active) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') stop()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, stop])

  const label = audition
    ? audition.error ??
      (audition.loading
        ? 'Loading the parts…'
        : auditionLabel(audition.audible, parts.length ? parts : nameless(scoreModel), barAt(scoreModel?.measureTimes ?? [], audition.from)))
    : null

  return { active, audible: audition?.audible ?? [], label, auditionScore, auditionPart, blip, stop }
}

/** A one-part score has no part list (no tabs): name its part from the model. */
function nameless(scoreModel) {
  return (scoreModel?.partIds ?? []).map((id, i) => ({ id, name: scoreModel.partNames?.[i] || 'the part' }))
}
