import { loadSongBars, loadSongLine, missedBars, takeFeedback } from '../practice/songBars.js'
import { spotLabel } from '../practice/takeSummary.js'
import { Trash2 } from 'lucide-react'
import AttemptShare from './AttemptShare.jsx'
import { useEffect, useRef, useState } from 'react'
import './SessionAttempts.css'
import { deleteAttemptRecording, getAttemptSamples, getRecordingUrl, saveAttemptFeedback } from '@backend/practiceSessions'
import { RUN_MODE_LABEL, attemptNotesLine, attemptTime, budgetOf, debounce, formatBytes, isPassageAttempt, passageBars } from '../practice/practiceSession.js'

/** "Bars 5–8 only" for a passage take, or "Passage only" where this device doesn't know the song's bars. */
function passageName(attempt) {
  const bars = passageBars(attempt.verdicts, loadSongBars(attempt, attempt.verdicts.length))
  return bars ? `${spotLabel(bars.first, bars.last)} only` : 'Passage only'
}

const AUTOSAVE_MS = 600
const RATINGS = [1, 2, 3, 4, 5]

/**
 * A browser's own recording (webm from MediaRecorder) carries no length, so
 * the player shows only the time played and can't be scrubbed. Seeking far
 * past the end makes the browser read to the end and learn the length; then
 * go back to the start.
 */
function showWholeRecording(event) {
  const audio = event.currentTarget
  if (Number.isFinite(audio.duration)) return
  const autoplay = audio.autoplay
  audio.pause()
  const settle = () => {
    if (!Number.isFinite(audio.duration)) return
    audio.removeEventListener('durationchange', settle)
    audio.currentTime = 0
    if (autoplay) audio.play().catch(() => {})
  }
  audio.addEventListener('durationchange', settle)
  audio.currentTime = 1e101
}

/**
 * "This session": the attempts recorded since the song was opened (change:
 * practice-sessions), each with its time, score and part, its recording to
 * play, a note that saves as you type, a 1–5 rating, and a way to drop the
 * recording while keeping the attempt. `session` is usePracticeSession's
 * return value.
 */
function SessionAttempts({ supabase, session }) {
  const { session: row, attempts, patchAttempt, storage, refreshStorage } = session
  if (!row && attempts.length === 0) return null

  return (
    <section className="session-attempts" aria-labelledby="session-attempts-title">
      <div className="session-attempts__head">
        <h3 id="session-attempts-title" className="session-attempts__title">
          This session
        </h3>
        {row?.ended_at && <span className="session-attempts__hint">Ended after 30 min without an attempt; the next one starts a new session.</span>}
        {session.startNew && attempts.length > 0 && (
          <button type="button" className="session-attempts__new" onClick={session.startNew}>
            New session
          </button>
        )}
      </div>
      {attempts.length === 0 ? (
        <p className="session-attempts__hint">Attempts you record now are kept here, and in Practice sessions later.</p>
      ) : (
        <ol className="session-attempts__list">
          {attempts.map((attempt, i) => (
            <AttemptRow
              share={false /* the card above already shares this sitting's latest take; Practice sessions shares any */}
              key={attempt.id}
              index={i + 1}
              attempt={attempt}
              supabase={supabase}
              onChange={(patch) => patchAttempt(attempt.id, patch)}
              onRecordingDeleted={refreshStorage}
            />
          ))}
        </ol>
      )}
      <RecordingBudget storage={storage} />
    </section>
  )
}

/** "Recordings: 3.4 MB of 100 MB" with a bar. */
export function RecordingBudget({ storage }) {
  if (!storage) return null
  const budget = budgetOf(storage.used_bytes, storage.cap_bytes)
  return (
    <p className={`session-budget ${budget.fraction > 0.9 ? 'session-budget--high' : ''}`}>
      <span className="session-budget__bar" aria-hidden="true">
        <span style={{ width: `${Math.round(budget.fraction * 100)}%` }} />
      </span>
      <span>
        Recordings: {formatBytes(budget.used)} of {formatBytes(budget.cap)}
        {budget.full ? ' · full. Delete some to keep new ones.' : ''}
      </span>
    </p>
  )
}

/**
 * One attempt with its feedback controls. `attempt` is a shared_attempt row
 * (or a SessionAttempt, which may already carry `recording_url`).
 * `onChange(patch)` reports what was saved so the parent's copy stays right.
 * `actions` go at the end of the row's first line; `showAudio` false leaves
 * the recording to the caller (an opened attempt already has a player).
 */
// Spots listed on a row before "+N more" opens the rest.
const SPOTS_SHOWN = 3

export function AttemptRow({ attempt, index, supabase, onChange, onRecordingDeleted, actions = null, showAudio = true, share = true, className = '' }) {
  const [note, setNote] = useState(attempt.self_note ?? '')
  const [noteState, setNoteState] = useState('idle') // idle | saving | saved | error
  const [rating, setRating] = useState(attempt.rating ?? null)
  const [audioUrl, setAudioUrl] = useState(attempt.recording_url ?? null)
  const [audioError, setAudioError] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState(null)
  // The latest onChange, for the debounced save made once per attempt.
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  // The debounced save, one per attempt; leaving the row saves what is pending.
  const autosave = useRef(null)
  useEffect(() => {
    const save = debounce(async (text) => {
      setNoteState('saving')
      try {
        await saveAttemptFeedback(supabase, attempt.id, { selfNote: text })
        onChangeRef.current?.({ self_note: text.trim() || null })
        setNoteState('saved')
      } catch (err) {
        console.error(err)
        setNoteState('error')
      }
    }, AUTOSAVE_MS)
    autosave.current = save
    return () => {
      save.flush()
      if (autosave.current === save) autosave.current = null
    }
  }, [supabase, attempt.id])

  const changeNote = (text) => {
    setNote(text)
    setNoteState('idle')
    autosave.current?.(text)
  }

  const rate = async (value) => {
    const next = value === rating ? null : value
    setRating(next)
    try {
      await saveAttemptFeedback(supabase, attempt.id, { rating: next })
      onChangeRef.current?.({ rating: next })
    } catch (err) {
      console.error(err)
      setError(err.message || 'Could not save the rating.')
      setRating(attempt.rating ?? null)
    }
  }

  const play = async () => {
    setAudioError(null)
    try {
      setAudioUrl(await getRecordingUrl(supabase, attempt))
    } catch (err) {
      console.error(err)
      setAudioError(err.message || 'Could not load the recording.')
    }
  }

  const removeRecording = async () => {
    if (!window.confirm('Delete this recording? The attempt, its score and your note stay.')) return
    setDeleting(true)
    setError(null)
    try {
      await deleteAttemptRecording(supabase, attempt)
      setAudioUrl(null)
      onChangeRef.current?.({ recording_path: null, recording_bytes: null, recording_url: null })
      onRecordingDeleted?.()
    } catch (err) {
      console.error(err)
      setError(err.message || 'Could not delete the recording.')
    } finally {
      setDeleting(false)
    }
  }

  // The summary the card showed after this take, rebuilt from what was saved: needs the song's line
  // (remembered on this device once the song has been opened) and the attempt's pitch trace.
  const [feedback, setFeedback] = useState(null)
  const [allSpots, setAllSpots] = useState(false)
  useEffect(() => {
    if (!Array.isArray(attempt.verdicts) || attempt.mode === 'wait') return undefined
    const song = loadSongLine(attempt, attempt.verdicts.length)
    if (!song) return undefined
    let live = true
    getAttemptSamples(supabase, attempt.id)
      .then((trace) => live && setFeedback(takeFeedback({ verdicts: attempt.verdicts, trace, song })))
      .catch((err) => console.error(err))
    return () => {
      live = false
    }
  }, [attempt.id, attempt.verdicts, attempt.mode, attempt, supabase])

  // A take of selected bars says which, so its score isn't read as the song's.
  const passage = isPassageAttempt(attempt) ? passageName(attempt) : null

  const missed = Array.isArray(attempt.verdicts)
    ? missedBars(attempt.verdicts, loadSongBars(attempt, attempt.verdicts.length), allSpots ? Infinity : undefined)
    : null

  const noteHint =
    noteState === 'saving' ? 'Saving…' : noteState === 'saved' ? 'Saved' : noteState === 'error' ? 'Could not save' : ''

  return (
    <li className={`attempt-row ${className}`.trim()}>
      <div className="attempt-row__head">
        {index !== undefined && <span className="attempt-row__index">#{index}</span>}
        <strong className="attempt-row__score">{Math.round(Number(attempt.accuracy))}%</strong>
        <span className="attempt-row__meta">
          {attemptTime(attempt.created_at)}
          {attempt.mode ? ` · ${RUN_MODE_LABEL[attempt.mode] ?? attempt.mode}${attempt.easy ? ' (Easy)' : ''}` : ''}
          {attempt.part_name ? ` · ${attempt.part_name}` : ''}
          {passage ? ` · ${passage}` : ''}
          {attempt.recording_bytes ? ` · ${formatBytes(attempt.recording_bytes)}` : ''}
        </span>
        <span className="attempt-row__rating" role="radiogroup" aria-label="Rate this attempt">
          {RATINGS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={`${value} of 5`}
              className={`attempt-row__star ${rating !== null && value <= rating ? 'is-on' : ''}`}
              onClick={() => rate(value)}
            >
              ★
            </button>
          ))}
        </span>
        {actions}
      </div>
      {attemptNotesLine(attempt.verdicts, attempt.mode) && (
        <p className="attempt-row__notes">{attemptNotesLine(attempt.verdicts, attempt.mode)}</p>
      )}
      {feedback && (
        <div className="attempt-row__feedback">
          <p className="attempt-row__headline">
            <span className="attempt-row__stars" aria-label={`${feedback.stars} of 3 stars`}>
              {[0, 1, 2].map((i) => (
                <span key={i} className={i < feedback.stars ? 'is-on' : undefined} aria-hidden="true">
                  ★
                </span>
              ))}
            </span>
            <strong>{feedback.title}</strong>
          </p>
          {feedback.spots.length > 0 && (
            <ul className="attempt-row__spots">
              {(allSpots ? feedback.spots : feedback.spots.slice(0, SPOTS_SHOWN)).map((spot) => (
                <li key={`${spot.time}-${spot.label}`} className={`attempt-row__spot attempt-row__spot--${spot.direction}`}>
                  <span className="attempt-row__glyph" aria-hidden="true">
                    {spot.glyph}
                  </span>
                  <span>
                    <b>{spot.label}</b> · {spot.words}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {feedback.spots.length > SPOTS_SHOWN && (
            <button type="button" className="attempt-row__more attempt-row__more--button" aria-expanded={allSpots} onClick={() => setAllSpots((open) => !open)}>
              {allSpots ? 'Show fewer' : `+${feedback.spots.length - SPOTS_SHOWN} more`}
            </button>
          )}
        </div>
      )}
      {!feedback && missed?.labels.length > 0 && (
        <p className="attempt-row__missed">
          <span className="attempt-row__missed-label">Go back to</span>
          {missed.labels.map((label) => (
            <span key={label} className="attempt-row__bar">
              {label}
            </span>
          ))}
          {(missed.more > 0 || allSpots) && (
            <button type="button" className="attempt-row__more attempt-row__more--button" aria-expanded={allSpots} onClick={() => setAllSpots((open) => !open)}>
              {allSpots ? 'Show fewer' : `+${missed.more} more`}
            </button>
          )}
        </p>
      )}

      {!showAudio ? null : attempt.recording_path ? (
        <div className="attempt-row__audio">
          {audioUrl ? (
            <audio
              className="attempt-row__player"
              controls
              src={audioUrl}
              autoPlay={!attempt.recording_url}
              onLoadedMetadata={showWholeRecording}
            />
          ) : (
            <button type="button" className="attempt-row__button" onClick={play}>
              ▶ Play recording
            </button>
          )}
          <button type="button" className="attempt-row__link" disabled={deleting} onClick={removeRecording}>
            <Trash2 size="1.05em" aria-hidden="true" /> {deleting ? 'Deleting…' : 'Delete recording'}
          </button>
          {audioError && <span className="attempt-row__error">{audioError}</span>}
        </div>
      ) : (
        <span className="attempt-row__hint">No recording kept.</span>
      )}

      {share && <AttemptShare supabase={supabase} attempt={attempt} />}
      <label className="attempt-row__note">
        <span className="attempt-row__note-label">
          Note to self {noteHint && <em className={`attempt-row__note-state attempt-row__note-state--${noteState}`}>{noteHint}</em>}
        </span>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="What went well, what to work on…"
          value={note}
          onChange={(event) => changeNote(event.target.value)}
          onBlur={() => autosave.current?.flush()}
        />
      </label>
      {error && <span className="attempt-row__error">{error}</span>}
    </li>
  )
}

export default SessionAttempts
