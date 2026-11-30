import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Tone from 'tone'
import './RecordPanel.css'
import { useMicPitch } from '../audio/useMicPitch.js'
import { useSheetOverlay } from '../audio/useSheetOverlay.js'
import { centsOff, classifyCents, findActiveNote, midiToNoteName, scoreAttempt } from '../audio/pitchDetector.js'
import { downloadBlob, safeFilename } from '../notation/exportNotation.js'
import { sampleVerdict } from '../share/sharedAttempt.js'
import { barAt } from '../notation/scoreModel.js'
import { getScoreSeconds } from '../playback/scoreClock.js'
import { melodyLine } from '../practice/practiceLogic.js'
import {
  barsLabel,
  mergeTake,
  recordingSlice,
  summarize,
  takeCovers,
  takeForSpot,
  updateSpots,
} from '../practice/replayLibrary.js'
import { createTakePlayer } from '../practice/takeAudio.js'
import ShareAttempt from './ShareAttempt.jsx'
import ReplayLibrary from './ReplayLibrary.jsx'

const SUNG_CLASS = 'practice-note--sung'
const MISSED_CLASS = 'practice-note--missed'
const PITCHY_CLASS = 'practice-note--pitchy'
const NOTE_CLASSES = [SUNG_CLASS, MISSED_CLASS, PITCHY_CLASS]
const CLASS_FOR = { ok: SUNG_CLASS, missed: MISSED_CLASS, flat: PITCHY_CLASS, sharp: PITCHY_CLASS, unsteady: PITCHY_CLASS }
// A take that got this close to its end counts as having reached it.
const END_SLACK_SECONDS = 0.5

/**
 * Playback clock in score seconds (at any tempo, so a slowed attempt still
 * lines up with the score), or null while the transport isn't running (mic
 * warm-up, permission prompt, count-in).
 */
const getTransportSeconds = () => (Tone.Transport.state === 'started' ? getScoreSeconds() : null)

const near = (a, b) => Math.abs(a - b) < 1e-6

/**
 * "Record attempt": starts the microphone and playback together, plots the
 * sung pitch on the sheet music while the cursor moves, and when playback
 * ends (or Stop is pressed) judges every note of the practised part that
 * was reached: green (sung), amber (sung flat, sharp or unsteady) or red
 * (missed).
 *
 * Record from a spot: with a start point (a clicked note, playback.start)
 * or a range (a replay-library spot, playback.start to playback.end) the
 * button reads "Sing from bar N" / "Sing bars N–M", playback counts in, and
 * the take is merged into the attempt already on screen: only the bars it
 * covered are judged again, the rest keep their result
 * (practice/replayLibrary.js mergeTake). Recording from the very beginning
 * starts a new attempt.
 *
 * The passages that went badly are listed under the result as the replay
 * library (ReplayLibrary.jsx): hear the passage, hear your own take of it,
 * loop it, sing it again. Each take's recording is kept in memory with the
 * attempt, for this visit only.
 *
 * The first take's recording can be downloaded, and the attempt shared as a
 * link (see ShareAttempt; `shareSong` describes the song without uploading it).
 */
function RecordPanel({ scoreModel, playback, sheetMusicRef, title, auth, supabase, shareSong }) {
  const melody = useMemo(
    () =>
      scoreModel
        ? scoreModel.notes.filter((n) => n.partIndex === 0).sort((a, b) => a.time - b.time)
        : [],
    [scoreModel],
  )
  // One note per onset, each with its index into scoreModel.notes: what gets judged and marked.
  const line = useMemo(() => (scoreModel ? melodyLine(scoreModel.notes) : []), [scoreModel])
  const overlay = useSheetOverlay(sheetMusicRef, scoreModel)
  const [armed, setArmed] = useState(false)
  // The attempt on screen (replayLibrary.js), its spots, and a counter that changes with every new attempt.
  const [attempt, setAttempt] = useState(null)
  const [spots, setSpots] = useState([])
  const [attemptNo, setAttemptNo] = useState(0)
  const [activity, setActivity] = useState(null) // { spotId, what: 'reference' | 'loop' | 'mine' | 'recording' }
  const [replayError, setReplayError] = useState(null)
  const attemptRef = useRef(null)
  const spotsRef = useRef([])
  const takeRef = useRef(null) // the take being recorded: { from, to, merge }
  const lastTimeRef = useRef(0) // the last score time playback was seen at
  const playerRef = useRef(null)
  const heardRef = useRef(null) // the library's reference playback: { to, loop, started }

  const commit = useCallback((nextAttempt, nextSpots) => {
    attemptRef.current = nextAttempt
    spotsRef.current = nextSpots
    setAttempt(nextAttempt)
    setSpots(nextSpots)
  }, [])

  const clearNoteMarks = useCallback(() => {
    NOTE_CLASSES.forEach((c) => sheetMusicRef.current?.clearMarks(c))
  }, [sheetMusicRef])

  /** Draw an attempt on the score: every judged note's colour and the pitch trace. `except` leaves a range blank. */
  const paint = useCallback(
    (shown, except = null) => {
      clearNoteMarks()
      overlay.clear()
      if (!shown) return
      const hidden = (time) => except && time >= except.from - 1e-6 && time < except.to
      for (const note of line) {
        const verdict = shown.verdicts[note.index]
        if (verdict && !hidden(note.time)) sheetMusicRef.current?.markNote(note.index, CLASS_FOR[verdict.kind])
      }
      for (const sample of shown.samples) {
        if (!hidden(sample.time)) overlay.addSample(sample, sampleVerdict(sample, melody))
      }
    },
    [clearNoteMarks, line, melody, overlay, sheetMusicRef],
  )

  // Leaving (another part, another mode, another song) takes the marks along.
  useEffect(() => clearNoteMarks, [clearNoteMarks])
  useEffect(
    () => () => {
      playerRef.current?.dispose()
      playerRef.current = null
    },
    [],
  )

  const handleSample = useCallback(
    (sample) => {
      const target = findActiveNote(melody, sample.time)
      overlay.addSample(sample, target ? classifyCents(centsOff(sample.midi, target.midi)) : 'rest')
    },
    [melody, overlay],
  )

  const mic = useMicPitch({ getTime: getTransportSeconds, onSample: handleSample })

  const running = playback.state === 'counting' || playback.state === 'playing' || playback.state === 'paused'

  /** Silence whatever the library is playing (the reference, a loop, a take). */
  const quiet = useCallback(() => {
    playerRef.current?.stop()
    heardRef.current = null
    setActivity(null)
    setReplayError(null)
  }, [])

  /**
   * Record a take from `from` (to `to`, when given). It becomes a new
   * attempt when it starts at the very beginning with no end, and is merged
   * into the attempt on screen otherwise.
   */
  const startTake = useCallback(
    async ({ from, to = null, spotId = null }) => {
      quiet()
      const partial = from > 0 || to !== null
      const merge = partial && Boolean(attemptRef.current)
      playback.stop()
      playback.setStart(from, to)
      if (merge) paint(attemptRef.current, { from, to: to ?? Infinity })
      else {
        commit(null, [])
        paint(null)
      }
      takeRef.current = { from, to, merge }
      lastTimeRef.current = from
      if (!(await mic.start())) {
        takeRef.current = null
        paint(attemptRef.current)
        return
      }
      // Mid-song there is nothing to come in on, so a partial take always gets its bar of clicks.
      await playback.play({ countIn: partial })
      setArmed(true)
      if (spotId) setActivity({ spotId, what: 'recording' })
    },
    [commit, mic, paint, playback, quiet],
  )

  const finishAttempt = useCallback(async () => {
    setArmed(false)
    setActivity(null)
    const range = takeRef.current
    takeRef.current = null
    const blob = await mic.stop()
    if (playback.state === 'counting' || playback.state === 'playing' || playback.state === 'paused') playback.stop()
    if (!range) return
    // Where the take really ended: its range's end (or the song's), unless Stop came first.
    const reached = lastTimeRef.current
    let to = range.to ?? Infinity
    if (reached < Math.min(to, playback.duration) - END_SLACK_SECONDS) to = reached
    const base = range.merge ? attemptRef.current : null
    if (!line.some((note) => takeCovers(note, range.from, to))) {
      // Stopped before a single note: nothing to judge, so the attempt stays as it was.
      paint(base)
      return
    }
    const take = { from: range.from, to, samples: [...mic.getSamples()], blob, anchors: [...mic.getAnchors()] }
    const next = mergeTake(base, line, take)
    commit(next, updateSpots(range.merge ? spotsRef.current : [], next, line, scoreModel, take))
    if (!range.merge) setAttemptNo((n) => n + 1)
    paint(next)
  }, [commit, line, mic, paint, playback, scoreModel])

  useEffect(() => {
    if (playback.state === 'playing') lastTimeRef.current = playback.position
  }, [playback.state, playback.position])

  // Playback reaching the end (or Stop) ends the attempt. Deferred a tick so
  // the state updates in finishAttempt don't cascade inside this effect.
  useEffect(() => {
    if (!(armed && mic.status === 'listening' && playback.state === 'stopped')) return undefined
    const id = setTimeout(finishAttempt, 0)
    return () => clearTimeout(id)
  }, [armed, mic.status, playback.state, finishAttempt])

  // The library's reference playback ending: a loop that ran to the end of
  // its bars goes round again; anything else (Stop, or the reference played
  // once) is over. `heard` waits for playback to have started, so the Stop
  // that precedes every Play isn't taken for the end.
  const playbackRef = useRef(playback)
  useEffect(() => {
    playbackRef.current = playback
  })
  useEffect(() => {
    const heard = heardRef.current
    if (!heard) return
    if (playback.state === 'playing' || playback.state === 'counting') {
      heard.started = true
      return
    }
    if (playback.state !== 'stopped' || !heard.started) return
    heard.started = false
    const again = heard.loop && lastTimeRef.current >= heard.to - 0.05
    setTimeout(() => {
      if (heardRef.current !== heard) return
      if (again) playbackRef.current.play()
      else {
        heardRef.current = null
        setActivity(null)
      }
    }, 0)
  }, [playback.state])

  const result = useMemo(() => (attempt ? scoreAttempt(attempt.samples, melody) : null), [attempt, melody])
  const notes = useMemo(() => (attempt ? summarize(attempt, line) : null), [attempt, line])
  // The earliest take still in the attempt: the full run, unless every bar of it has been sung again.
  const recording = attempt?.takes[0]?.blob ?? null
  const retaken = (attempt?.takes.length ?? 0) > 1

  useEffect(() => {
    if (!import.meta.env.DEV) return
    window.__harmonic = {
      ...(window.__harmonic ?? {}),
      getTransportSeconds: getScoreSeconds,
      isTransportRunning: () => Tone.Transport.state === 'started',
      lastResult: result,
      lastRecordingSize: recording?.size ?? null,
      attempt,
      spots,
    }
  }, [result, recording, attempt, spots])

  // The spot the playback range is on, if it is on one (a click on a note moves it off).
  const selected =
    playback.end === null ? null : (spots.find((s) => near(s.from, playback.start) && near(s.to, playback.end)) ?? null)

  /** The stretch of a recorded take that holds a spot, or null: { blob, offset, duration }. */
  const mineFor = useCallback(
    (spot) => {
      const take = attempt && takeForSpot(attempt, spot)
      if (!take?.blob) return null
      const slice = recordingSlice(take.anchors, Math.max(spot.from, take.from), Math.min(spot.to, take.to))
      return slice && { blob: take.blob, ...slice }
    },
    [attempt],
  )

  const selectSpot = useCallback(
    (spot) => {
      quiet()
      if (running) playback.stop()
      if (selected?.id === spot.id) playback.setStart(0)
      else playback.setStart(spot.from, spot.to)
    },
    [playback, quiet, running, selected],
  )

  const playReference = useCallback(
    async (spot, what) => {
      quiet()
      playback.stop()
      playback.setStart(spot.from, spot.to)
      lastTimeRef.current = spot.from
      heardRef.current = { to: spot.to, loop: what === 'loop', started: false }
      setActivity({ spotId: spot.id, what })
      await playback.play()
    },
    [playback, quiet],
  )

  const playMine = useCallback(
    async (spot) => {
      const mine = mineFor(spot)
      if (!mine) return
      quiet()
      if (running) playback.stop()
      if (!playerRef.current) playerRef.current = createTakePlayer()
      setActivity({ spotId: spot.id, what: 'mine' })
      try {
        await playerRef.current.play(mine.blob, mine.offset, mine.duration)
      } catch (err) {
        console.error(err)
        setReplayError('That recording could not be played back in this browser.')
      }
      setActivity((a) => (a?.spotId === spot.id && a.what === 'mine' ? null : a))
    },
    [mineFor, playback, quiet, running],
  )

  const stopLibrary = useCallback(() => {
    if (takeRef.current) {
      finishAttempt()
      return
    }
    quiet()
    if (running) playback.stop()
  }, [finishAttempt, playback, quiet, running])

  const clearAttempt = useCallback(() => {
    quiet()
    if (playback.end !== null) playback.setStart(0)
    commit(null, [])
    paint(null)
  }, [commit, paint, playback, quiet])

  const live = mic.current
  const liveTarget = live ? findActiveNote(melody, live.time) : null
  const liveCents = live && liveTarget ? centsOff(live.midi, liveTarget.midi) : null
  const liveVerdict = liveCents === null ? 'rest' : classifyCents(liveCents)
  const listening = mic.status === 'listening'
  const busy = listening || armed || mic.status === 'requesting'

  let recordLabel = attempt ? '● Record a new attempt' : '● Record attempt'
  if (scoreModel && playback.end !== null) {
    const bars = barsLabel(barAt(scoreModel.measureTimes, playback.start), barAt(scoreModel.measureTimes, playback.end - 1e-3))
    recordLabel = `● Sing ${bars.toLowerCase()}`
  } else if (scoreModel && playback.start > 0) {
    recordLabel = `● Sing from bar ${barAt(scoreModel.measureTimes, playback.start)}`
  }

  return (
    <section className="record-panel">
      <div className="record-panel__row">
        {listening ? (
          <button type="button" className="record-panel__button record-panel__button--stop" onClick={finishAttempt}>
            ■ Stop attempt
          </button>
        ) : (
          <button
            type="button"
            className="record-panel__button"
            disabled={!scoreModel || mic.status === 'requesting'}
            onClick={() => startTake({ from: playback.start, to: playback.end, spotId: selected?.id })}
          >
            {mic.status === 'requesting' ? 'Starting microphone…' : recordLabel}
          </button>
        )}
        {listening && (
          <span className={`record-panel__live record-panel__live--${liveVerdict}`} aria-live="polite">
            {live
              ? `${live.noteName}${liveTarget ? ` · target ${midiToNoteName(liveTarget.midi)} (${liveCents > 0 ? '+' : ''}${Math.round(liveCents)}¢)` : ' · rest'}`
              : 'listening…'}
          </span>
        )}
        {!listening && attempt && (playback.start > 0 || playback.end !== null) && (
          <span className="record-panel__hint">Only these bars are judged again; the rest of your attempt stays.</span>
        )}
        {mic.status === 'error' && <span className="record-panel__error">{mic.error}</span>}
      </div>

      {result && (
        <div className="record-panel__result">
          <strong>{Math.round(result.accuracy)}% in tune</strong>
          {notes && notes.judged > 0 && (
            <span>
              {notes.sung} of {notes.judged} notes sung
              {notes.missed ? ` · ${notes.missed} missed (red)` : ''}
              {notes.offPitch ? ` · ${notes.offPitch} off pitch (amber)` : ''}
              {notes.judged < notes.total ? ` · ${notes.total - notes.judged} not sung yet` : ''}
            </span>
          )}
          <span>
            {result.inTune} of {result.scoredFrames} frames within 50¢
            {result.octaveAgnosticAccuracy > result.accuracy + 0.5
              ? ` · ${Math.round(result.octaveAgnosticAccuracy)}% ignoring octave`
              : ''}
          </span>
          {recording && (
            <button
              type="button"
              className="record-panel__link"
              onClick={() => downloadBlob(recording, `${safeFilename(title || 'attempt')}-attempt.webm`)}
            >
              Download {retaken ? 'first take' : 'recording'} ({Math.round(recording.size / 1024)} KB)
            </button>
          )}
          <button type="button" className="record-panel__link" disabled={busy} onClick={clearAttempt}>
            Clear trace
          </button>
          {/* Saved once per attempt, as it was first sung; retakes aren't saved (see add-replay-library/design.md). */}
          <ShareAttempt
            key={attemptNo}
            auth={auth}
            supabase={supabase}
            song={shareSong}
            samples={attempt.samples}
            accuracy={result.accuracy}
            recording={recording}
          />
          {retaken && auth.user && (
            <span className="record-panel__hint">The saved and shared copy is your first take; retakes stay on this device.</span>
          )}
        </div>
      )}

      {attempt && (
        <ReplayLibrary
          spots={spots}
          selectedId={selected?.id ?? null}
          activity={activity}
          busy={busy}
          canPlayMine={(spot) => Boolean(mineFor(spot))}
          onSelect={selectSpot}
          onReference={(spot) => playReference(spot, 'reference')}
          onLoop={(spot) => playReference(spot, 'loop')}
          onMine={playMine}
          onRecord={(spot) => startTake({ from: spot.from, to: spot.to, spotId: spot.id })}
          onStop={stopLibrary}
        />
      )}
      {replayError && <span className="record-panel__error">{replayError}</span>}
    </section>
  )
}

export default RecordPanel
