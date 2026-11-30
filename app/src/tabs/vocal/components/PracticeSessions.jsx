import { ChevronDown, FileMusic } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import './PracticeSessions.css'
import { listPracticeSessions, listSessionAttempts, recordingStorageUsed } from '@backend/practiceSessions'
import { listSessionRuns } from '@backend/practiceRuns'
import { timeAgo } from '../../home/homeFormat.js'
import { RUN_MODE_LABEL, attemptTime, groupSessionsBySong, runNotesLine, sessionLength, sessionSummary } from '../practice/practiceSession.js'
import { AttemptRow, RecordingBudget } from './SessionAttempts.jsx'

const INSTRUMENT = { guitar: 'Guitar', voice: 'Vocal' }

/**
 * Previous practice sessions (change: practice-sessions), one card per
 * song: the song with a summary (times practised, attempts, best, last
 * practised), and under it that song's sessions newest first, each a
 * compact row that opens to its attempts with the same feedback controls
 * as "This session". For one song (`song` = { songId, fingerprint, title },
 * from the song's toolbar or Home) only that card, open; for every song
 * (from the library) the most recently practised card is open. Keyed by
 * song in VocalTab, so a different song starts it fresh.
 *
 * Each session lists its attempts (with how many notes were hit) and its
 * scored Wait for me / Trouble spots runs (with their note counts). Each
 * song card has Practise (open the song, continuing a recent session) and
 * New session (open it with a fresh session): `onPractise(entry, { fresh })`.
 * `instrument` ('voice' | 'guitar') lists only that tab's sessions, so
 * Practise opens the song where it was practised.
 */
function PracticeSessions({ auth, supabase, song, instrument = null, onPractise = null, onOpenAttempt = null, onStartPractice, practiceActionLabel }) {
  const [sessions, setSessions] = useState(null)
  const [storage, setStorage] = useState(null)
  const [error, setError] = useState(null)
  const [reloads, setReloads] = useState(0) // bumped to load again (a recording deleted)
  const signedIn = Boolean(auth.configured && auth.user && supabase)
  const songId = song?.songId ?? null
  const fingerprint = song?.fingerprint ?? null

  const fetchAll = useCallback(
    () =>
      Promise.all([
        listPracticeSessions(supabase, { songId, songFingerprint: songId ? null : fingerprint, instrument }),
        recordingStorageUsed(supabase),
      ]),
    [supabase, songId, fingerprint, instrument],
  )

  useEffect(() => {
    if (!signedIn) return undefined
    let live = true
    fetchAll().then(
      ([list, used]) => {
        if (!live) return
        setSessions(list)
        setStorage(used)
        setError(null)
      },
      (err) => {
        console.error(err)
        if (live) setError(err.message || 'Could not load your practice sessions.')
      },
    )
    return () => {
      live = false
    }
  }, [signedIn, fetchAll, reloads])
  const load = () => setReloads((n) => n + 1)

  if (!auth.configured) {
    return <p className="practice-sessions__hint">Practice sessions need the cloud, which isn’t configured on this copy of the app.</p>
  }
  if (!auth.ready) return <p className="practice-sessions__hint">Checking your sign-in…</p>
  if (!auth.user) return <p className="practice-sessions__hint">Your practice history, attempts, and notes appear here after you sign in on Home.</p>

  const songs = sessions ? groupSessionsBySong(sessions) : null

  return (
    <div className="practice-sessions">
      {songs?.length !== 0 && <p className="practice-sessions__intro">
        {song ? (
          <>
            Every sitting at <strong>{song.title}</strong>, newest first, with its attempts and your notes.
          </>
        ) : (
          'Each song you’ve practised, with every sitting, its attempts and your notes.'
        )}
      </p>}
      {error && <p className="practice-sessions__error">{error}</p>}
      {songs === null && !error && <p className="practice-sessions__hint">Loading…</p>}
      {songs?.length === 0 && (
        <div>
          <p className="practice-sessions__hint">
            {instrument === 'guitar'
              ? 'Your completed Wait for me and Trouble spots runs will appear here.'
              : 'Your recorded attempts will appear here.'}
          </p>
          {onStartPractice && (
            <button type="button" className="home-link-button" onClick={onStartPractice}>
              {practiceActionLabel}
            </button>
          )}
        </div>
      )}
      {songs?.length > 0 && (
        <ul className="practice-sessions__list">
          {songs.map((entry, i) => (
            <SongCard
              key={entry.key}
              entry={entry}
              supabase={supabase}
              openAtFirst={Boolean(song) || i === 0}
              onRecordingDeleted={load}
              onPractise={onPractise}
              onOpenAttempt={onOpenAttempt}
            />
          ))}
        </ul>
      )}
      <RecordingBudget storage={storage} />
    </div>
  )
}

/** One song: its summary, and its sessions underneath (the latest open). */
function SongCard({ entry, supabase, openAtFirst, onRecordingDeleted, onPractise, onOpenAttempt }) {
  const [open, setOpen] = useState(openAtFirst)
  const { summary } = entry

  return (
    <li className="practice-song">
      <button type="button" className="practice-song__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="practice-song__title">
          {entry.song_title}
          <small>{INSTRUMENT[entry.instrument] ?? entry.instrument}</small>
        </span>
        <span className="practice-song__summary">
          Practised {summary.times} {summary.times === 1 ? 'time' : 'times'} · {summary.attempts}{' '}
          {summary.attempts === 1 ? 'attempt' : 'attempts'}
          {summary.best !== null && <> · best <strong>{summary.best}%</strong></>} · last {timeAgo(summary.lastPractised)}
        </span>
        <span className="practice-session__chevron" aria-hidden="true">
          <ChevronDown size={18} className={open ? 'is-open' : undefined} />
        </span>
      </button>
      {onPractise && (
        <div className="practice-song__actions">
          <button type="button" className="practice-song__button" onClick={() => onPractise(entry, { fresh: false })}>
            Practise
          </button>
          <button type="button" className="practice-song__button practice-song__button--new" onClick={() => onPractise(entry, { fresh: true })}>
            + New session
          </button>
        </div>
      )}
      {open && (
        <ol className="practice-song__sessions">
          {entry.sessions.map((session, i) => (
            <SessionItem key={session.id} session={session} supabase={supabase} openAtFirst={i === 0} onRecordingDeleted={onRecordingDeleted} onOpenAttempt={onOpenAttempt} />
          ))}
        </ol>
      )}
    </li>
  )
}

/** One sitting: a compact row that opens to its attempts. */
function SessionItem({ session, supabase, openAtFirst, onRecordingDeleted, onOpenAttempt = null }) {
  const [open, setOpen] = useState(openAtFirst)
  const [attempts, setAttempts] = useState(null) // with signed URLs once opened
  const [runs, setRuns] = useState(null) // scored Wait for me / Trouble spots runs
  const [error, setError] = useState(null)
  const summary = sessionSummary(session.attempts)
  const started = new Date(session.started_at)

  useEffect(() => {
    if (!open || attempts) return undefined
    let live = true
    Promise.all([listSessionAttempts(supabase, session.id), listSessionRuns(supabase, session.id).catch(() => [])]).then(
      ([rows, scored]) => {
        if (!live) return
        setAttempts(rows)
        setRuns(scored)
      },
      (err) => {
        console.error(err)
        if (live) setError(err.message || 'Could not load the attempts.')
      },
    )
    return () => {
      live = false
    }
  }, [open, attempts, supabase, session.id])

  const patch = (id, changes) => setAttempts((list) => list?.map((a) => (a.id === id ? { ...a, ...changes } : a)) ?? list)

  return (
    <li className="practice-session">
      <button type="button" className="practice-session__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="practice-session__when">
          {started.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })},{' '}
          {started.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
          <small>
            {sessionLength(session)}
            {session.ended_at ? '' : ' · open'}
          </small>
        </span>
        <span className="practice-session__summary">
          {summary ? (
            <>
              {summary.attempts} {summary.attempts === 1 ? 'attempt' : 'attempts'}
              {summary.best !== null && <> · best <strong>{summary.best}%</strong></>}
              {summary.recordings ? ` · ${summary.recordings} ${summary.recordings === 1 ? 'recording' : 'recordings'}` : ''}
            </>
          ) : (
            'no attempts'
          )}
        </span>
        <span className="practice-session__chevron" aria-hidden="true">
          <ChevronDown size={18} className={open ? 'is-open' : undefined} />
        </span>
      </button>
      {open && (
        <div className="practice-session__body">
          {error && <p className="practice-sessions__error">{error}</p>}
          {!attempts && !error && <p className="practice-sessions__hint">Loading…</p>}
          {attempts?.length === 0 && !runs?.length && <p className="practice-sessions__hint">No attempts in this session.</p>}
          {attempts?.length > 0 && (
            <ol className="session-attempts__list">
              {attempts.map((attempt, i) => (
                <AttemptRow
                  key={attempt.id}
                  index={i + 1}
                  attempt={attempt}
                  supabase={supabase}
                  onChange={(changes) => patch(attempt.id, changes)}
                  onRecordingDeleted={onRecordingDeleted}
                  actions={
                    onOpenAttempt && (
                      <button type="button" className="attempt-row__open" onClick={() => onOpenAttempt(attempt.id)}>
                        <FileMusic size="1.05em" aria-hidden="true" /> See it on the sheet music
                      </button>
                    )
                  }
                />
              ))}
            </ol>
          )}
          {runs?.length > 0 && (
            <div className="practice-runs">
              <h4 className="practice-runs__title">Scored runs</h4>
              <ol className="practice-runs__list">
                {runs.map((run) => {
                  const notes =
                    run.notes_total === null
                      ? null
                      : { total: run.notes_total, right: run.notes_right, half: run.notes_half, missed: run.notes_missed }
                  return (
                    <li key={run.id} className="practice-runs__item">
                      <strong className="practice-runs__score">{Math.round(run.score)}</strong>
                      <span className="practice-runs__mode">{RUN_MODE_LABEL[run.mode] ?? run.mode}</span>
                      <span className="practice-runs__meta">
                        {attemptTime(run.created_at)}
                        {run.part_name ? ` · ${run.part_name}` : ''}
                      </span>
                      {notes && <span className="practice-runs__notes">{runNotesLine(run.mode, notes)}</span>}
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

export default PracticeSessions
