import { microphoneError } from '../../audio/capture/microphoneError.js'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, AudioLines, Mic, RefreshCw } from 'lucide-react'
import { attachRecording, getSharedAttempt, getSharedRecordingUrl, saveAttempt } from '@backend/attempts'
import SongLibrary from '../vocal/components/SongLibrary.jsx'
import '../vocal/components/ShareAttempt.css'
import { readRehearsalLink, rehearsalRequest } from './songRehearsal.js'
import { guideDuration, guideFingerprint, guideVersion, recordRehearsalGuide } from './rehearsalGuide.js'
import RehearsalPlayback from './RehearsalPlayback.jsx'
import { loadRehearsalTrack } from './rehearsalTransport.js'
import RehearsalScore from './RehearsalScore.jsx'
import TipAnchor from '../../ui/onboarding/Tip.jsx'
import { useOnboardingBusy } from '../../ui/onboarding/useOnboarding.js'
import { fingerprintBytes, shareUrlFor } from '../vocal/share/sharedAttempt.js'
import './SongRehearsals.css'

const songTitle = (key) => key === 'ode-to-joy' ? 'Ode to Joy' : key
const timingMessages = {
  missing_timing: 'This recording has no usable timing map.',
  different_run: 'This recording uses a different practice mode, range, or transposition.',
  uneven_timing: 'This take changes speed, pauses, or jumps within the song.',
  partial_run: 'This take does not cover the full guide.',
}

// The score file a rehearsal is for, by fingerprint, when it is a file
// (0027: rehearsal_song_key is 'file:<fingerprint>' for one; a built-in
// Ode to Joy is 'ode-to-joy' and a catalog song 'catalog:<id>').
const rehearsalFingerprint = (row) =>
  row.source_fingerprint ?? (row.arrangement_key?.startsWith('file:') ? row.arrangement_key.slice(5) : null)

// Each built-in song's fingerprint, read once per page load (the files are a
// few KB and cached by the service worker). Only needed when a rehearsal is
// for a file that isn't one of your own songs.
const builtInPrints = new Map()
function builtInFingerprint(song) {
  if (!builtInPrints.has(song.id)) {
    builtInPrints.set(song.id, fetch(song.url)
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .then((bytes) => (bytes ? fingerprintBytes(bytes) : null))
      .catch(() => null))
  }
  return builtInPrints.get(song.id)
}

/**
 * The Songs library and its shared rehearsals: pending invitations to
 * accept, and an opened rehearsal's workspace in place of the library.
 *
 * By default (Guitar) an accepted rehearsal is a card of its own after the
 * songs. With `attach` (Vocal), a rehearsal is shown on the card of the song
 * it is for instead, so a song appears once: `leading({ actionFor })` renders
 * the person's own songs before the built-in ones (actionFor(fingerprint)
 * gives that song's rehearsal buttons), `claimed` lists their fingerprints,
 * and only a rehearsal for a song in neither list keeps a card of its own.
 */
export default function SongRehearsals({ supabase, userId, instrument, songs, onSelectSong, renderMeta, tip, attach = false, leading = null, claimed = [] }) {
  const [rows, setRows] = useState(null)
  const [opened, setOpened] = useState(() => readRehearsalLink()?.id ?? null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!supabase || !userId) return undefined
    let current = true
    rehearsalRequest(supabase, 'list_song_rehearsals')
      .then((data) => { if (current) setRows(data) })
      .catch((err) => { if (current) setError(err.message) })
    return () => { current = false }
  }, [supabase, userId, revision])

  useEffect(() => {
    if (!opened || !supabase || !userId) return undefined
    let current = true
    const reload = () => { if (current) setRevision((value) => value + 1) }
    const channel = supabase.channel(`rehearsal-mix-${opened}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'song_rehearsal', filter: `id=eq.${opened}`,
      }, reload)
      .subscribe((status) => { if (status === 'SUBSCRIBED') reload() })
    return () => {
      current = false
      supabase.removeChannel(channel)
    }
  }, [opened, supabase, userId])
  async function respond(row, accept) {
    setBusy(true)
    setError(null)
    try {
      await rehearsalRequest(supabase, 'respond_to_song_rehearsal', { rehearsal: row.id, accept })
      setRows((previous) => previous.flatMap((item) => item.id !== row.id ? [item] : accept ? [{ ...item, status: 'accepted' }] : []))
      if (accept) setOpened(row.id)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const active = rows?.find((row) => row.id === opened && row.status === 'accepted')
  const accepted = (rows ?? []).filter((row) => row.status === 'accepted')
  const { matches: builtInFor, printOf } = useBuiltInMatches(attach ? accepted : [], songs, attach ? claimed : [])
  // With `attach`: a built-in song you also have as your own file (the same
  // bytes) shows once, as yours; each rehearsal goes to the card of its song
  // (yours by fingerprint, a built-in by key or fingerprint); the rest keep a card.
  const yours = (song) => claimed.includes(printOf(song.id))
  const shownSongs = attach ? songs.filter((song) => !yours(song)) : songs
  const forYourSong = (row, fingerprint) =>
    rehearsalFingerprint(row) === fingerprint || printOf(builtInFor.get(row.id)) === fingerprint
  const loose = attach ? accepted.filter((row) => !claimed.some((print) => forYourSong(row, print)) && !builtInFor.has(row.id)) : accepted
  const sharedCards = loose.map((row) => ({
    id: row.id, title: row.song_title || songTitle(row.arrangement_key), rehearsal: true,
  }))
  const pending = (rows ?? []).filter((row) => row.status === 'pending')
  const chips = (list) => <RehearsalButtons rows={list} onOpen={setOpened} />
  const actionFor = (fingerprint) => chips(accepted.filter((row) => forYourSong(row, fingerprint)))
  const builtInAction = attach
    ? (song) => (song.rehearsal ? null : chips(accepted.filter((row) => builtInFor.get(row.id) === song.id)))
    : null

  function close() {
    const url = new URL(window.location.href)
    if (url.searchParams.get('rehearsal') === opened) {
      url.searchParams.delete('rehearsal')
      url.searchParams.delete('instrument')
      window.history.replaceState(null, '', url)
    }
    setOpened(null)
  }

  return (
    <section aria-label="Songs and shared rehearsals">
      {error && <p role="alert">{error}</p>}
      {active ? (
        <RehearsalDetail key={active.id} supabase={supabase} userId={userId} instrument={instrument} row={active} songs={songs} mixRevision={revision}
          onChanged={() => setRevision((current) => current + 1)} onClose={close} />
      ) : (
        <>
          <TipAnchor id={tip}>
            {leading?.({ actionFor })}
            <SongLibrary songs={[...shownSongs, ...sharedCards]}
              onSelectSong={(song) => song.rehearsal ? setOpened(song.id) : onSelectSong(song)}
              renderMeta={(song) => song.rehearsal
                ? <span className="song-library__rehearsal-label">Shared rehearsal</span>
                : renderMeta(song)}
              renderAction={builtInAction} />
          </TipAnchor>
          {pending.length > 0 && <ul>{pending.map((row) => (
            <li key={row.id}>
              <span>{row.song_title || songTitle(row.arrangement_key)} · {row.creator_name}</span>{' '}
              <button type="button" className="share-attempt__button" disabled={busy} onClick={() => respond(row, true)}>Accept invitation</button>
              <button type="button" className="share-attempt__button share-attempt__button--quiet" disabled={busy} onClick={() => respond(row, false)}>Decline invitation</button>
            </li>
          ))}</ul>}
        </>
      )}
    </section>
  )
}

/**
 * Which built-in song each rehearsal is for (`matches`: rehearsal id -> song
 * id), and each built-in song's fingerprint (`printOf(song id)`). The
 * built-in Ode to Joy matches by its key; any other built-in by its file's
 * fingerprint. The files are read only when needed: some of your own songs
 * to compare them with, or a rehearsal for a file that isn't one of yours.
 */
function useBuiltInMatches(rows, songs, claimed) {
  const [byPrint, setByPrint] = useState(() => new Map()) // fingerprint -> song id
  const wanted = rows
    .filter((row) => row.arrangement_key !== 'ode-to-joy')
    .map(rehearsalFingerprint)
    .filter((print) => print && !claimed.includes(print))
  const need = wanted.length > 0 || claimed.length > 0
  useEffect(() => {
    if (!need) return undefined
    let current = true
    Promise.all(songs.map(async (song) => [await builtInFingerprint(song), song.id])).then((pairs) => {
      if (current) setByPrint(new Map(pairs.filter(([print]) => print)))
    })
    return () => { current = false }
  }, [need, songs])
  const odeToJoy = songs.find((song) => song.id.startsWith('ode-to-joy'))?.id
  const matches = new Map()
  for (const row of rows) {
    const song = row.arrangement_key === 'ode-to-joy' ? odeToJoy : byPrint.get(rehearsalFingerprint(row))
    if (song) matches.set(row.id, song)
  }
  const prints = new Map([...byPrint].map(([print, id]) => [id, print]))
  return { matches, printOf: (id) => (id ? prints.get(id) ?? null : null) }
}

/** A song card's shared rehearsals: one button each, opening its workspace. */
function RehearsalButtons({ rows, onOpen }) {
  if (rows.length === 0) return null
  return (
    <div className="song-library__rehearsals">
      {rows.map((row) => (
        <button key={row.id} type="button" className="song-library__rehearsal-open" onClick={() => onOpen(row.id)}>
          <AudioLines size="1em" aria-hidden="true" />
          {rows.length > 1 ? `Shared rehearsal · ${row.creator_name}` : 'Shared rehearsal'}
        </button>
      ))}
    </div>
  )
}

function RehearsalDetail({ supabase, userId, instrument, row, songs, mixRevision, onClose, onChanged }) {
  const [data, setData] = useState(null)
  const [attempt, setAttempt] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [revision, setRevision] = useState(0)
  const [captureState, setCaptureState] = useState(null)
  const [fresh, setFresh] = useState(null)
  const [scoreTime, setScoreTime] = useState(null)
  useOnboardingBusy(Boolean(captureState))
  const initializedForm = useRef(false)
  const capture = useRef(null)
  const uploadedTake = useRef(null)
  const [saveStage, setSaveStage] = useState(null)
  const preview = fresh?.preview
  const sourceInMix = data?.tracks.some((track) => track.attempt_id === row.source_attempt_id && track.recording_path)

  useEffect(() => () => capture.current?.abort(), [])

  useEffect(() => {
    if (!preview) return undefined
    return () => URL.revokeObjectURL(preview)
  }, [preview])

  useEffect(() => {
    let current = true
    const params = { rehearsal: row.id }
    Promise.all([
      rehearsalRequest(supabase, 'list_song_rehearsal_tracks', params),
      rehearsalRequest(supabase, 'list_song_rehearsal_takes', params),
      supabase.from('song_rehearsal_member').select('user_id', { count: 'exact', head: true })
        .eq('rehearsal_id', row.id).eq('status', 'pending'),
    ]).then(([tracks, takes, members]) => {
      if (!current) return
      if (members.error) throw members.error
      setData({ tracks, takes, pending: members.count })
      if (initializedForm.current) return
      initializedForm.current = true
      const mine = tracks.find((track) => track.user_id === userId)
      const selected = mine?.attempt_id ?? row.preferred_attempt_id
      setAttempt(takes.some((take) => take.id === selected) ? selected : '')
      setLabel(mine?.part_label ?? '')
    }).catch((err) => { if (current) setError(err.message) })
    return () => { current = false }
  }, [supabase, row.id, row.preferred_attempt_id, userId, revision, mixRevision])

  async function record() {
    const controller = new AbortController()
    capture.current = controller
    uploadedTake.current = null
    setFresh(null)
    setScoreTime(null)
    setError(null)
    setMessage(null)
    setCaptureState('starting')
    try {
      let guideInstrument = 'guitar'
      const loadGuide = useClickGuide ? undefined : async (context, signal) => {
        const bucket = supabase.storage.from('recordings')
        const rawTimeline = !backingTrack || row.uses_recording_guide
        const source = rawTimeline && row.source_attempt_id ? await getSharedAttempt(supabase, row.source_attempt_id) : null
        if (source) guideInstrument = source.instrument
        else if (!useClickGuide && row.arrangement_key === 'ode-to-joy' && duration < guideDuration - 0.12) guideInstrument = 'voice'
        if (backingTrack) {
          const guide = await loadRehearsalTrack(context, bucket, backingTrack, duration, signal)
          return { ...guide, timing: source?.timing }
        }
        if (!source?.recording_path) throw new Error('The shared recording is unavailable.')
        const guide = await loadRehearsalTrack(context, bucket, {
          recording_path: source.recording_path, recording_offset: 0, user_id: source.user_id,
        }, null, signal)
        return { ...guide, timing: source.timing }
      }
      const onScoreTime = (seconds) => {
        const scale = row.arrangement_key === 'ode-to-joy' && guideInstrument !== instrument
          ? (instrument === 'voice' ? 100 / 120 : 120 / 100)
          : 1
        setScoreTime(seconds * scale)
      }
      const result = await recordRehearsalGuide(controller.signal, () => setCaptureState('recording'), { duration, loadGuide, onScoreTime })
      if (!controller.signal.aborted) setFresh({ ...result, preview: URL.createObjectURL(result.blob) })
    } catch (err) {
      if (!controller.signal.aborted) setError(microphoneError(err))
    } finally {
      if (capture.current === controller) {
        capture.current = null
        setCaptureState(null)
      }
    }
  }

  function refresh() {
    initializedForm.current = false
    setError(null)
    setData(null)
    setRevision((current) => current + 1)
  }

  async function withdraw() {
    setBusy(true)
    setError(null)
    try {
      await rehearsalRequest(supabase, 'withdraw_song_rehearsal_track', { rehearsal: row.id })
      refresh()
      setMessage('Take withdrawn.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function discard() {
    capture.current?.abort()
    capture.current = null
    uploadedTake.current = null
    setCaptureState(null)
    setFresh(null)
    setScoreTime(null)
  }

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)
    let stage = 'Saving attempt'
    try {
      if (fresh && !uploadedTake.current) {
        setSaveStage(stage)
        if (duration === 0) {
          await rehearsalRequest(supabase, 'use_received_recording_as_guide', {
            rehearsal: row.id, duration: fresh.timing.at(-1)[1],
          })
        }
        const saved = await saveAttempt(supabase, {
          songTitle: title,
          songId: useClickGuide ? null : row.source_song_id,
          songFormat: useClickGuide ? 'musicxml' : row.source_format,
          songFingerprint: useClickGuide ? guideFingerprint[instrument] : row.source_fingerprint,
          instrument,
          partName: 'Guide recording',
          accuracy: 0,
          samples: [],
          rehearsalGuide: useClickGuide ? guideVersion : 'shared-take:v1',
          mode: row.source_mode ?? (useClickGuide && instrument === 'guitar' ? 'trouble' : null),
          fullRun: true,
          timing: fresh.timing,
        })
        uploadedTake.current = saved
      }
      if (fresh && !uploadedTake.current.recording_path) {
        stage = 'Uploading recording'
        setSaveStage(stage)
        uploadedTake.current = await attachRecording(supabase, uploadedTake.current, fresh.blob)
      }
      stage = 'Contributing take'
      setSaveStage(stage)
      await rehearsalRequest(supabase, 'add_song_rehearsal_take', {
        rehearsal: row.id, attempt: fresh ? uploadedTake.current.id : attempt, label: label.trim(),
      })
      discard()
      refresh()
      onChanged()
      setMessage('Take contributed.')
    } catch (err) {
      setError(stage + ' failed: ' + err.message + '. Select Contribute take to retry.')
    } finally {
      setSaveStage(null)
      setBusy(false)
    }
  }

  const timingIssue = data?.takes.find((take) => take.id === attempt)?.timing_issue
  const title = row.song_title || songTitle(row.arrangement_key)
  const duration = row.arrangement_duration ?? guideDuration
  const useClickGuide = !row.uses_recording_guide && row.arrangement_key === 'ode-to-joy'
    && Math.abs(duration - guideDuration) < 0.12 && Boolean(guideFingerprint[instrument])
  const backingTrack = data?.tracks.find((track) => track.recording_path && track.user_id !== userId)
    ?? data?.tracks.find((track) => track.recording_path)
  const canRecord = useClickGuide || Boolean((backingTrack || (duration === 0 && row.source_attempt_id))
    && (row.source_song_id || row.source_fingerprint))

  return (
    <div className="rehearsal-workspace">
      <header className="rehearsal-workspace__heading">
        <button type="button" className="rehearsal-button rehearsal-button--secondary" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" /> Songs</button>
        <h1>{title}</h1>
        <span className="song-library__rehearsal-label">Shared rehearsal</span>
      </header>
      <RehearsalScore supabase={supabase} row={row} instrument={instrument} songs={songs} scoreTime={scoreTime} />
      {error && <p role="alert">{error}</p>}
      {saveStage && <p role="status">{saveStage}…</p>}
      {message && <p role="status">{message}</p>}
      {!data && !error && <p>Loading rehearsal…</p>}
      {data && (
        <>
          {(!fresh && (canRecord || row.source_attempt_id || data.tracks.some((track) => track.recording_path))) && (
            <div className="rehearsal-workspace__transport">
              {captureState ? (
                <div className="rehearsal-workspace__guide">
                  <button type="button" className="rehearsal-button rehearsal-button--secondary" onClick={discard}>Cancel recording</button>
                  <p role="status">{captureState === 'starting' ? 'Opening microphone…' : 'Recording through the end of the guide…'}</p>
                </div>
              ) : (
                <>
              {row.source_attempt_id && <SentTake supabase={supabase} attemptId={row.source_attempt_id} inMix={sourceInMix} />}
              {data.tracks.some((track) => track.recording_path) && (
                <TipAnchor id="songs.rehearsal.playback">
                  <RehearsalPlayback key={JSON.stringify([duration, data.tracks.map((t) => [t.attempt_id, t.recording_path, t.recording_offset])])} supabase={supabase} tracks={data.tracks} userId={userId} duration={duration} />
                </TipAnchor>
              )}
              {canRecord && (
                <TipAnchor id="songs.rehearsal.record"><div className="rehearsal-workspace__guide">
                  <button type="button" className="rehearsal-button rehearsal-button--record" disabled={busy} onClick={record}><Mic size={17} aria-hidden="true" /> Record with guide</button>
                  <p>{useClickGuide ? 'Use headphones. Four-beat count-in, then eight bars at 100 BPM.' : 'Use headphones. The shared take starts after a four-beat count-in.'}</p>
                </div></TipAnchor>
              )}
                </>
              )}
            </div>
          )}
          <section className="rehearsal-workspace__parts" aria-label="Rehearsal takes">
          <div className="rehearsal-workspace__section-heading">
            <h2>Rehearsal takes</h2>
            <button type="button" className="rehearsal-button rehearsal-button--secondary"
              disabled={busy || Boolean(captureState) || Boolean(fresh)} onClick={refresh}><RefreshCw size={15} aria-hidden="true" /> Refresh takes</button>
          </div>
          {data.tracks.length > 0 ? <ul className="rehearsal-workspace__tracks" aria-label="Contributed parts">{data.tracks.map((track) => (
            <li key={track.user_id}>
              <AudioLines size={18} aria-hidden="true" />
              <div><strong>{track.part_label} · {track.contributor_name}</strong>
                {!track.recording_path && <small>Recording unavailable</small>}
              </div>
              {track.user_id === userId && (
                <button type="button" className="rehearsal-button rehearsal-button--secondary"
                  disabled={busy || Boolean(captureState) || Boolean(fresh)} onClick={withdraw}>Withdraw my take</button>
              )}
            </li>
          ))}</ul> : null}
          {data.pending > 0 && <p>{data.pending} pending {data.pending === 1 ? 'invitation' : 'invitations'}</p>}
          <form className="rehearsal-workspace__form" onSubmit={save}>
            {data.takes.length > 0 && !fresh && (
              <label>Your saved take{' '}
                <select value={attempt} onChange={(event) => setAttempt(event.target.value)} disabled={busy || Boolean(captureState)}>
                  <option value="">Choose a recording</option>
                  {data.takes.map((take) => (
                    <option key={take.id} value={take.id}>
                      {take.part_name || (take.instrument === 'voice' ? 'Vocal' : 'Guitar')} · {new Date(take.created_at).toLocaleString()}
                      {take.timing_issue ? ' · Needs a fresh pass' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!fresh && timingIssue && <p role="status">{timingMessages[timingIssue]} {canRecord ? 'Record a fresh take with the guide.' : 'This rehearsal needs a full timed run before it can play together.'}</p>}
            {row.source_mode && data.takes.length === 0 && !fresh && !captureState && (
              <p>No saved {row.source_mode === 'wait' ? 'Wait for me' : 'Trouble spots'} recording for this song yet.</p>
            )}
            {fresh && (
              <>
                <p>Review your recording before contributing it.</p>
                {preview && <audio controls src={preview} aria-label="Preview your recording" />}
                <button type="button" className="rehearsal-button rehearsal-button--secondary" disabled={busy} onClick={discard}>Discard recording</button>
              </>
            )}
            {(data.takes.length > 0 || fresh) && (
              <>
                <label>Your part label{' '}
                  <input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Lead vocals" maxLength={100} required disabled={busy} />
                </label>
                <button type="submit" className="rehearsal-button" disabled={busy || Boolean(captureState) || (!fresh && (!attempt || Boolean(timingIssue))) || !label.trim()}>Contribute take</button>
              </>
            )}
          </form>
          </section>
        </>
      )}
    </div>
  )
}

function SentTake({ supabase, attemptId, inMix }) {
  const [take, setTake] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let current = true
    async function load() {
      const attempt = await getSharedAttempt(supabase, attemptId)
      if (!attempt) throw new Error('The original sent take is unavailable.')
      const url = inMix ? null : await getSharedRecordingUrl(supabase, attempt)
      if (current) setTake({ attempt, url })
    }
    load().catch((err) => { if (current) setError(err.message) })
    return () => { current = false }
  }, [supabase, attemptId, inMix])

  if (error) return <p role="status">{error}</p>
  if (!take) return <p>Loading sent take…</p>
  return (
    <div className="rehearsal-workspace__sent">
      <strong>{inMix ? 'Sent take in the mix' : 'Sent take'}</strong>
      {!inMix && take.url && <audio controls preload="metadata" src={take.url} aria-label="Play sent take" />}
      <a href={shareUrlFor(attemptId, window.location.origin, take.attempt.instrument)}>Open original attempt</a>
    </div>
  )
}
