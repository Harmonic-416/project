import { Link, Send } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import './ShareAttempt.css'
import { attachRecording, saveAttempt, sendAttemptToFriends, shareAttempt, shareAttemptLink, updateAttemptResult } from '@backend/attempts'
import { deleteAttemptRecording } from '@backend/practiceSessions'
import { listFriends } from '@backend/friends'
import { displayNameFor } from '../../../auth/authHelpers.js'
import { shareUrlFor, toTrace } from '../share/sharedAttempt.js'
import { formatBytes, keepByDefault } from '../practice/practiceSession.js'
import { namesList } from '../../home/homeFormat.js'
import { keepSongOnAccount } from '../../home/songSharing.js'

/**
 * Shown under a finished attempt (Vocal: a recorded run; Guitar: a Wait for
 * me or Trouble spots run). While signed in, the attempt is saved privately as soon as it
 * appears, so Home can show the song under "Working on" and give feedback on
 * it. From here it can also go further:
 *
 *   - Copy link: anyone who signs in with the link can open it.
 *   - Send to friends: it shows up on their Home page, where they can comment.
 *
 * Only the pitch trace (or, for guitar, the verdict on every note), the
 * score and optionally the recording are stored with the attempt. The song
 * is named, not copied: a catalog or built-in song both people have, or a
 * file by its fingerprint. A file of the sender's own is kept on their
 * account (migration 0019), and the friends an attempt is sent to may read
 * it there (0020), so it opens for them; sending makes sure it is there
 * first. Someone with only the link opens their own copy of the file.
 *
 * `song` is { songId, title, format, fingerprint, builtin, partId, partName, withOthers }.
 *
 * With `session` (usePracticeSession's value; the Vocal tab passes it) the
 * attempt is saved into the open practice session and reported back to it,
 * and "Keep recording" stores the audio right away — on by default while it
 * fits the recording budget, off once it doesn't; unticking it again deletes
 * the audio and keeps the attempt. Without a session the recording is only
 * uploaded when the attempt is shared or sent.
 *
 * A guitar run always keeps its recording (no checkbox): it's uploaded as
 * soon as the run is saved, retried if the connection drops, and a share or
 * send never goes out without it. The person it's shared with hears it.
 *
 * A guitar run also says what kind it was (change: guitar-run-history):
 * `mode` ('wait' | 'trouble'), `easy` (the song's Easy version) and
 * `fullRun` (first note to the end; only those count toward the song's last
 * and best score). If `accuracy` / `verdicts` change after the save (a
 * Trouble spots run re-checked note by note), the saved row is corrected.
 * `onSaved(row)` hears about the save and any correction. `timing` says
 * where in the song the recording is (guitar/song/follow/recordingTiming),
 * so whoever opens it sees the cursor follow the playing.
 */
function ShareAttempt({
  auth,
  supabase,
  song,
  samples = [],
  accuracy,
  recording,
  instrument = 'voice',
  verdicts = null,
  session = null,
  mode = null,
  easy = null,
  fullRun = null,
  timing = null,
  onSaved = null,
}) {
  const alwaysKeep = instrument === 'guitar'
  const [includeRecording, setIncludeRecording] = useState(() =>
    session && !alwaysKeep ? keepByDefault(recording?.size ?? 0, session.storage) : true,
  )
  const [audioBusy, setAudioBusy] = useState(false)
  const audioOp = useRef(null) // the attach / delete in flight
  const [saved, setSaved] = useState(null) // the saved attempt row
  const [saveFailed, setSaveFailed] = useState(false)
  const [saveRetry, setSaveRetry] = useState(0)
  const [recordingFailed, setRecordingFailed] = useState(false)
  const [state, setState] = useState('idle') // idle | sharing | shared | error
  const [link, setLink] = useState(null)
  const [message, setMessage] = useState(null)
  const [picking, setPicking] = useState(false)
  const savingRef = useRef(null)

  const signedIn = Boolean(auth.configured && auth.user && supabase)
  const identifiable = Boolean(song.songId || song.fingerprint)

  // What gets stored, fixed when the attempt appears (its props are final by then).
  const [details] = useState(() => ({
    sharerName: displayNameFor(auth.user) || null,
    songId: song.songId,
    songTitle: song.title,
    songFormat: song.format,
    songFingerprint: instrument === 'guitar' || !song.songId ? song.fingerprint : null,
    partId: song.partId,
    partName: song.partName,
    withOthers: song.withOthers,
    samples: toTrace(samples),
    accuracy: Math.round(accuracy * 10) / 10,
    instrument,
    verdicts,
    mode,
    easy,
    fullRun,
    timing,
    guitarShift: song.guitarShift,
  }))
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  // In a session, "Keep recording" acts at once: ticked stores the audio,
  // unticked (after it was kept) deletes it. The attempt stays either way.
  // A guitar run stores it at once, session or not. One operation at a
  // time; `row` is the saved attempt to act on.
  const sessionRef = useRef(session)
  sessionRef.current = session
  const keepRecording = useCallback(
    (wantKept, row) => {
      const live = sessionRef.current
      if ((!live && !alwaysKeep) || !row || !recording || audioOp.current) return
      const isKept = Boolean(row.recording_path)
      if (wantKept === isKept) return
      setRecordingFailed(false)
      setAudioBusy(true)
      setMessage(null)
      const op = wantKept
        ? withRetries(() => attachRecording(supabase, row, recording))
        : deleteAttemptRecording(supabase, row).then(() => ({ ...row, recording_path: null, recording_bytes: null }))
      audioOp.current = op
      op.then(
        (next) => {
          setSaved(next)
          setState((current) => (current === 'error' ? 'idle' : current))
          live?.patchAttempt(next.id, { recording_path: next.recording_path, recording_bytes: next.recording_bytes, recording_url: null })
          live?.refreshStorage()
        },
        (err) => {
          console.error(err)
          setMessage(
            wantKept
              ? `Couldn’t upload your recording: ${err.message || 'unknown error'}`
              : err.message || 'Could not delete the recording.',
          )
          setState('error')
          // A guitar run still wants its recording: Retry, or the next share tries again.
          if (wantKept) setRecordingFailed(true)
          else if (!alwaysKeep) setIncludeRecording(isKept)
        },
      ).finally(() => {
        audioOp.current = null
        setAudioBusy(false)
      })
    },
    [supabase, recording, alwaysKeep],
  )

  // Save once per finished attempt (the ref survives StrictMode's re-run),
  // under the open practice session when there is one; then keep the
  // recording if the box started ticked.
  useEffect(() => {
    if (!signedIn || !identifiable) return undefined
    if (!savingRef.current) {
      const open = sessionRef.current
      savingRef.current = (open ? open.ensureSessionId() : Promise.resolve(null)).then((sessionId) =>
        saveAttempt(supabase, { ...details, sessionId }),
      )
      savingRef.current
        .then((row) => {
          sessionRef.current?.addAttempt(row)
          onSavedRef.current?.(row)
          if (includeRecording) keepRecording(true, row)
        })
        .catch(() => {})
    }
    let live = true
    savingRef.current.then(
      (row) => live && setSaved(row),
      (err) => {
        console.error(err)
        if (live) setSaveFailed(true)
      },
    )
    return () => {
      live = false
    }
    // `includeRecording` / `keepRecording` only matter on the first run, which creates the save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, identifiable, supabase, details, saveRetry])

  // A result that changed after the save (the note-by-note re-check): correct the saved row.
  const savedId = saved?.id ?? null
  useEffect(() => {
    if (!savedId) return
    const rounded = Math.round(accuracy * 10) / 10
    if (rounded === details.accuracy && sameVerdicts(verdicts, details.verdicts)) return
    let live = true
    updateAttemptResult(supabase, savedId, { verdicts, accuracy: rounded }).then(
      () => {
        if (!live) return
        const patch = { accuracy: rounded, verdicts }
        setSaved((row) => (row ? { ...row, ...patch } : row))
        sessionRef.current?.patchAttempt(savedId, patch)
        onSavedRef.current?.({ ...saved, ...patch })
      },
      (err) => console.error(err),
    )
    return () => {
      live = false
    }
    // `saved` rides along for onSaved; the row id, the result and the frozen details decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedId, accuracy, verdicts, supabase, details])

  if (!auth.configured) return null
  if (!auth.user) {
    return <p className="share-attempt__hint">Sign in on the Home tab to save and share this attempt.</p>
  }
  if (!identifiable) return null

  /** The saved row, with the recording attached if asked for (an upload in flight is waited for). */
  const ready = async () => {
    let row = saved ?? (await savingRef.current?.catch(() => null))
    if (!row) return null
    if (audioOp.current) row = (await audioOp.current.catch(() => null)) ?? row
    if (includeRecording && recording && !row.recording_path) {
      const unattached = row
      row = await withRetries(() => attachRecording(supabase, unattached, recording))
      setSaved(row)
    }
    return row
  }

  const copyLink = async () => {
    setState('sharing')
    setMessage(null)
    try {
      let row = await ready()
      if (row) await shareAttemptLink(supabase, row.id)
      // Saving didn't work: share the old way, as a new row.
      else row = await shareAttempt(supabase, details, includeRecording ? recording : null)
      const url = shareUrlFor(row.id, window.location.origin, instrument)
      setLink(url)
      setState('shared')
      await offer(url, song.title)
    } catch (err) {
      console.error(err)
      setMessage(err.message || 'Could not share this attempt.')
      setState('error')
    }
  }

  // The phone's share sheet when there is one, else the clipboard.
  const offer = async (url, title) => {
    try {
      if (navigator.share) {
        await navigator.share({ title: `My attempt at ${title}`, url })
        return
      }
    } catch (err) {
      if (err?.name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Link copied.')
    } catch {
      setMessage('Copy the link below.')
    }
  }

  const status = !saved
    ? saveFailed
      ? 'Could not save your attempt.'
      : 'Saving…'
    : recording && (alwaysKeep || session) && includeRecording
      ? saved.recording_path
        ? 'Saved with your recording.'
        : audioBusy ? 'Attempt saved. Uploading recording…' : 'Attempt saved. Recording pending.'
      : 'Saved to your Home page.'
  const uploadFailed = recordingFailed && includeRecording && saved && !saved.recording_path && !audioBusy

  return (
    <div className="share-attempt">
      {state === 'shared' && link ? (
        <>
          <input className="share-attempt__link" readOnly value={link} onFocus={(event) => event.target.select()} />
          <button type="button" className="share-attempt__button share-attempt__button--quiet" onClick={() => offer(link, song.title)}>
            <Link size="1.1em" aria-hidden="true" /> Share link
          </button>
        </>
      ) : (
        <button type="button" className="share-attempt__button share-attempt__button--quiet" disabled={state === 'sharing'} onClick={copyLink}>
          <Link size="1.1em" aria-hidden="true" /> {state === 'sharing' ? 'Sharing…' : 'Copy link'}
        </button>
      )}
      <button
        type="button"
        className="share-attempt__button share-attempt__send"
        disabled={!saved}
        aria-expanded={picking}
        onClick={() => setPicking((open) => !open)}
      >
        <Send size="1.1em" aria-hidden="true" /> Send to friends
      </button>
      {recording && !alwaysKeep && (
        <label className="share-attempt__option">
          <input
            type="checkbox"
            checked={includeRecording}
            disabled={state === 'sharing' || audioBusy || Boolean(session && !saved)}
            onChange={(event) => {
              setIncludeRecording(event.target.checked)
              if (session) keepRecording(event.target.checked, saved)
            }}
          />
          {session ? `Keep recording (${formatBytes(recording.size)})` : 'Include my recording'}
        </label>
      )}
      {recording && !alwaysKeep && !includeRecording && (
        <span className="share-attempt__hint">Without the recording, whoever you share it with sees your marks but can’t hear you.</span>
      )}
      {message && <span className={state === 'error' ? 'share-attempt__error' : 'share-attempt__hint'}>{message}</span>}
      {saveFailed && (
        <button type="button" className="share-attempt__button share-attempt__button--quiet" onClick={() => {
          savingRef.current = null
          setSaveFailed(false)
          setSaveRetry((value) => value + 1)
        }}>
          Retry saving attempt
        </button>
      )}
      {uploadFailed && (
        <button type="button" className="share-attempt__button share-attempt__button--quiet" onClick={() => keepRecording(true, saved)}>
          Retry upload
        </button>
      )}
      {status && !message && <span className="share-attempt__hint">{status}</span>}
      {picking && saved && (
        <FriendPicker
          supabase={supabase}
          onSend={async (friends) => {
            const row = await ready()
            // A file of the sender's own: on their account before it's sent, so it opens for the friend.
            const ownFile = !song.songId && !song.builtin
            const songKept = ownFile ? await keepSongOnAccount(supabase, song.fingerprint) : true
            await sendAttemptToFriends(supabase, row.id, friends.map((f) => f.user_id))
            setMessage(
              `Sent to ${namesList(friends.map((f) => f.display_name))}. It’s on their Home page.${
                songKept ? '' : ` ${song.title} couldn’t be kept on your account, so they’ll need their own copy of the file.`
              }`,
            )
            setState('idle')
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {state === 'shared' && !song.songId && !song.builtin && (
        <p className="share-attempt__hint">
          Someone with the link opens their own copy of {song.title} to see it. Friends you send it to get the song with
          it.
        </p>
      )}
    </div>
  )
}

// A dropped connection is worth another try; a full recording budget or a refusal isn't.
const NETWORK_ERROR = /networkerror|failed to fetch|load failed|network request failed/i

async function withRetries(task, delaysMs = [1000, 3000]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task()
    } catch (err) {
      if (attempt >= delaysMs.length || !NETWORK_ERROR.test(err?.message ?? '')) throw err
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]))
    }
  }
}

const sameVerdicts = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]))

/** Tick friends, then Send. */
export function FriendPicker({ supabase, onSend, onClose }) {
  const [friends, setFriends] = useState(null)
  const [chosen, setChosen] = useState(() => new Set())
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let live = true
    listFriends(supabase)
      .then((list) => live && setFriends(list.filter((f) => f.kind === 'friend')))
      .catch((err) => live && setError(err.message))
    return () => {
      live = false
    }
  }, [supabase])

  const toggle = (id) =>
    setChosen((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      await onSend(friends.filter((f) => chosen.has(f.user_id)))
    } catch (err) {
      console.error(err)
      setError(err.message || 'Could not send it.')
      setSending(false)
    }
  }

  return (
    <div className="share-attempt__picker" role="group" aria-label="Send to friends">
      {friends === null && !error && <p className="share-attempt__hint">Loading your friends…</p>}
      {friends?.length === 0 && (
        <p className="share-attempt__hint">No friends yet. Add some in the Social tab with their name#tag or your invite link.</p>
      )}
      {friends?.length > 0 && (
        <ul className="share-attempt__friends">
          {friends.map((friend) => (
            <li key={friend.user_id}>
              <label className={`share-attempt__friend${chosen.has(friend.user_id) ? ' is-chosen' : ''}`}>
                <input type="checkbox" checked={chosen.has(friend.user_id)} onChange={() => toggle(friend.user_id)} />
                <span className="share-attempt__initial" aria-hidden="true">
                  {(friend.display_name ?? '?').trim().charAt(0).toUpperCase() || '?'}
                </span>
                <span className="share-attempt__name">{friend.display_name ?? 'Unnamed friend'}</span>
                {friend.tag && <span className="share-attempt__tag">#{friend.tag}</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="share-attempt__picker-actions">
        <button type="button" className="share-attempt__button" disabled={chosen.size === 0 || sending} onClick={send}>
          {sending ? 'Sending…' : chosen.size > 1 ? `Send to ${chosen.size} friends` : 'Send'}
        </button>
        <button type="button" className="share-attempt__button share-attempt__button--quiet" onClick={onClose}>
          Cancel
        </button>
      </div>
      {error && <span className="share-attempt__error">{error}</span>}
    </div>
  )
}

export default ShareAttempt