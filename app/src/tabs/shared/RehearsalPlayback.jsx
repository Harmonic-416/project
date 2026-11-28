import { useEffect, useRef, useState } from 'react'
import { Headphones, Pause, Play } from 'lucide-react'
import { createRehearsalTransport, loadRehearsalTrack } from './rehearsalTransport.js'
import '../vocal/components/PlaybackControls.css'

const formatTime = (time) => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`

export default function RehearsalPlayback({ supabase, tracks, userId, duration }) {
  const [status, setStatus] = useState('idle')
  const [position, setPosition] = useState(0)
  const [muted, setMuted] = useState(false)
  const [unavailable, setUnavailable] = useState([])
  const [error, setError] = useState(null)
  const session = useRef(null)

  const eligible = tracks.filter((track) => track.recording_path && Number.isFinite(track.recording_offset))
  const playable = eligible.filter((track) => !unavailable.includes(track.user_id))
  const canPractice = playable.some((track) => track.user_id === userId) && playable.some((track) => track.user_id !== userId)

  useEffect(() => () => release(session), [])

  useEffect(() => {
    if (status !== 'playing') return undefined
    let frame
    function update() {
      const transport = session.current?.transport
      if (!transport) return
      const time = transport.currentPosition()
      setPosition(time)
      if (time >= duration) {
        transport.pause()
        setStatus('paused')
      } else {
        frame = requestAnimationFrame(update)
      }
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [status, duration])

  async function play() {
    setError(null)
    let active = session.current
    try {
      if (!active) {
        if (typeof AudioContext === 'undefined') throw new Error('Playback is unavailable in this browser.')
        const context = new AudioContext()
        active = { context, controller: new AbortController(), transport: null }
        session.current = active
        setStatus('loading')
        await context.resume()
        const bucket = supabase.storage.from('recordings')
        const results = await Promise.allSettled(eligible.map((track) =>
          loadRehearsalTrack(context, bucket, track, duration, active.controller.signal)))
        if (session.current !== active) return
        const loaded = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
        setUnavailable(eligible.filter((track) => !loaded.some(({ userId: id }) => id === track.user_id)).map((track) => track.user_id))
        if (loaded.length === 0) throw new Error('The recordings could not be loaded. Refresh takes to try again.')
        active.transport = createRehearsalTransport(context, loaded, duration)
      } else {
        await active.context.resume()
      }
      if (session.current !== active) return
      active.transport.play()
      setPosition(active.transport.currentPosition())
      setStatus('playing')
    } catch (err) {
      if (active && session.current !== active) return
      release(session)
      setMuted(false)
      setError(err.message)
      setStatus('idle')
    }
  }

  function pause() {
    const transport = session.current.transport
    transport.pause()
    setPosition(transport.currentPosition())
    setStatus('paused')
  }

  function seek(event) {
    const time = Number(event.target.value)
    session.current.transport.seek(time)
    setPosition(time)
    if (time >= duration) setStatus('paused')
  }

  function toggleMute() {
    const next = !muted
    session.current.transport.mute(next ? userId : null)
    setMuted(next)
  }

  if (!eligible.length || !duration) return <p>No playable takes yet.</p>
  const loaded = status === 'playing' || status === 'paused'

  return (
    <div className="rehearsal-player" role="group" aria-label="Rehearsal playback">
      <div className="playback-controls rehearsal-player__controls">
      <button type="button" className="playback-controls__button rehearsal-button"
        disabled={status === 'loading' || !playable.length}
        onClick={status === 'playing' ? pause : play}>
        {status === 'playing' ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        {status === 'loading' ? 'Loading recordings…' : status === 'playing' ? 'Pause mix' : 'Play mix'}
      </button>
        <input type="range" className="playback-controls__seek" aria-label="Rehearsal position"
          min="0" max={duration} step="0.01" value={position} disabled={!loaded}
          aria-valuetext={formatTime(position)} onChange={seek} />
      <span className="playback-controls__time" aria-hidden="true">{formatTime(position)} / {formatTime(duration)}</span>
      </div>
      <button type="button" className="rehearsal-button rehearsal-button--secondary rehearsal-player__practice"
        aria-pressed={muted} disabled={!loaded || !canPractice} onClick={toggleMute}>
        <Headphones size={16} aria-hidden="true" />
        Practice without my part
      </button>
      {!canPractice && <p>Practice with your part muted requires your own take and a bandmate’s take.</p>}
      {unavailable.length > 0 && <p role="status">Unavailable in this mix: {
        tracks.filter((track) => unavailable.includes(track.user_id))
          .map((track) => `${track.part_label} (${track.contributor_name})`).join(', ')
      }</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

function release(session) {
  const active = session.current
  session.current = null
  if (!active) return
  active.controller.abort()
  active.transport?.dispose()
  active.context.close().catch(() => {})
}
