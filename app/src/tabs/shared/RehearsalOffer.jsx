import { useEffect, useState } from 'react'
import { rehearsalRequest } from './songRehearsal.js'
import TipAnchor from '../../ui/onboarding/Tip.jsx'
import './SongRehearsals.css'

export default function RehearsalOffer({ supabase, attemptId, instrument }) {
  const [candidate, setCandidate] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!supabase) return undefined
    let current = true
    rehearsalRequest(supabase, 'received_rehearsal_candidate', { source_attempt: attemptId })
      .then((rows) => { if (current) setCandidate(rows?.[0] ?? null) })
      .catch(() => {})
    return () => { current = false }
  }, [supabase, attemptId])

  if (!candidate) return null
  if (candidate.rehearsal_id) {
    const url = new URL(window.location.href)
    url.search = new URLSearchParams({ rehearsal: candidate.rehearsal_id, instrument }).toString()
    url.hash = ''
    return <div className="rehearsal-offer">
      <p role="status">{candidate.song_title} · Shared rehearsal is available in Songs.</p>
      <a href={url.href}>Open shared rehearsal</a>
    </div>
  }

  async function start() {
    setBusy(true)
    setError(null)
    try {
      const id = await rehearsalRequest(supabase, 'start_received_song_rehearsal', { source_attempt: attemptId })
      setCandidate((previous) => ({ ...previous, rehearsal_id: id }))
    } catch (err) {
      setError(err.message || 'Could not start the shared rehearsal.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <TipAnchor id="home.rehearsal.convert"><div className="share-attempt">
      <button type="button" className="hp-button hp-button--small" disabled={busy} onClick={start}>Convert to shared attempt</button>
      {error && <p role="alert">{error}</p>}
    </div></TipAnchor>
  )
}
