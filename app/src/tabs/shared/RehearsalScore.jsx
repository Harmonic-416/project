import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { fetchCatalogSong, fetchCloudNotation } from '../vocal/songs/cloudLibrary.js'
import { fetchSongOfAttempt } from '../home/songSharing.js'
import { loadMyFile } from '../home/myFiles.js'
import { fingerprintBytes } from '../vocal/share/sharedAttempt.js'
import { loadNotation } from '../vocal/notation/loadNotation.js'
import SheetMusicViewer from '../vocal/components/SheetMusicViewer.jsx'

const GuitarScore = lazy(() => import('../guitar/song/GuitarScore.jsx'))

async function renderableScore(file, instrument) {
  if (instrument === 'voice' && !/\.(?:gp[345x]?|alphatex|atex)$/i.test(file.filename)) {
    return loadNotation(file.bytes, file.filename)
  }
  const { loadGuitarNotation } = await import('../guitar/notation/loadGuitarNotation.js')
  return loadGuitarNotation(file.bytes, file.filename)
}

async function findScore(supabase, row, instrument, songs, signal) {
  if (row.arrangement_key === 'ode-to-joy') {
    const directory = instrument === 'guitar' ? 'guitar-songs' : 'midi-files'
    const response = await fetch(`${import.meta.env.BASE_URL}${directory}/ode-to-joy.musicxml`, { signal })
    if (response.ok) return { bytes: await response.arrayBuffer(), filename: 'ode-to-joy.musicxml' }
  }
  if (row.source_song_id) {
    const song = await fetchCatalogSong(supabase, row.source_song_id)
    if (song) return { bytes: await fetchCloudNotation(supabase, song), filename: `${song.title}.musicxml` }
  }
  if (!row.source_fingerprint) return null
  const mine = await loadMyFile(row.source_fingerprint).catch(() => null)
  if (mine) return { bytes: mine.bytes, filename: mine.name }

  for (const song of songs) {
    signal.throwIfAborted()
    const response = await fetch(song.url, { signal })
    if (!response.ok) continue
    const bytes = await response.arrayBuffer()
    if (await fingerprintBytes(bytes) === row.source_fingerprint) return { bytes, filename: song.filename }
  }

  const shared = await fetchSongOfAttempt(supabase, {
    id: row.source_attempt_id, song_fingerprint: row.source_fingerprint,
  })
  return shared ? { bytes: shared.bytes, filename: shared.name } : null
}

export default function RehearsalScore({ supabase, row, instrument, songs, scoreTime }) {
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [model, setModel] = useState(null)
  const viewer = useRef(null)
  const lastStep = useRef(null)
  const reportError = useCallback((err) => setError(err.message), [])

  useEffect(() => {
    const controller = new AbortController()
    async function open() {
      const file = await findScore(supabase, row, instrument, songs, controller.signal)
      if (!file) throw new Error('The score file for this rehearsal is unavailable.')
      const loaded = await renderableScore(file, instrument)
      if (!controller.signal.aborted) setResult(loaded)
    }
    open().catch((err) => {
      if (!controller.signal.aborted) setError(err.message)
    })
    return () => controller.abort()
  }, [supabase, row.source_attempt_id, row.source_song_id, row.source_fingerprint, row.arrangement_key, instrument, songs])

  useEffect(() => {
    if (!model?.cursorTimestamps?.length || !viewer.current) return
    if (scoreTime === null) {
      viewer.current.reset()
      lastStep.current = null
      return
    }
    const next = model.cursorTimestamps.findIndex((time) => time > scoreTime + 0.005)
    const step = next < 0 ? model.cursorTimestamps.length - 1 : Math.max(0, next - 1)
    if (lastStep.current === step) return
    if (lastStep.current === null) viewer.current.show()
    viewer.current.goToStep(step)
    lastStep.current = step
  }, [model, scoreTime])

  if (error) return <p role="status">{error}</p>
  return (
    <section className="rehearsal-workspace__score" aria-label="Rehearsal score">
      <Suspense fallback={<p>Loading score…</p>}>
        {!result ? <p>Loading score…</p> : result.score
          ? <GuitarScore score={result.score} songKey={row.source_fingerprint || row.arrangement_key} hideControls readOnly />
          : <SheetMusicViewer ref={viewer} content={result.content} onReady={setModel} onError={reportError} />}
      </Suspense>
    </section>
  )
}
