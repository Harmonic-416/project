import { useCallback, useEffect, useRef, useState } from 'react'
import { createPitchTracker, midiToNoteName } from './pitchDetector.js'

const UI_INTERVAL_MS = 50
// How often the recording's clock is tied to the playback clock (see getAnchors).
const ANCHOR_INTERVAL_MS = 100

/**
 * Microphone → pitch samples, entirely client-side (live audio never leaves
 * the device; see README architecture rules). Every analysed frame becomes
 * { time, frequency, midi, clarity, noteName } where `time` comes from
 * `getTime()` — the playback clock — so samples line up with the score.
 * A MediaRecorder runs alongside and yields a compressed webm/opus Blob on
 * stop(), the shape the backend's uploadRecording expects.
 *
 * getAnchors() says where the recording and the playback clock met:
 * [recordingSeconds, playbackTime] pairs noted every 100 ms while `getTime()`
 * was running, so a passage of the score can be found in the audio again
 * whatever came before it (a count-in, a slowed tempo, a pause). See
 * practice/replayLibrary.js recordingTimeFor.
 */
export function useMicPitch({ getTime, onSample }) {
  const [status, setStatus] = useState('idle') // idle | requesting | listening | error
  const [error, setError] = useState(null)
  const [current, setCurrent] = useState(null)
  const rigRef = useRef(null)
  const samplesRef = useRef([])
  const anchorsRef = useRef([])
  const getTimeRef = useRef(getTime)
  const onSampleRef = useRef(onSample)

  useEffect(() => {
    getTimeRef.current = getTime
    onSampleRef.current = onSample
  }, [getTime, onSample])

  const stop = useCallback(
    () =>
      new Promise((resolve) => {
        const rig = rigRef.current
        rigRef.current = null
        if (!rig) {
          resolve(null)
          return
        }
        cancelAnimationFrame(rig.raf)
        const releaseAudio = () => {
          rig.stream.getTracks().forEach((track) => track.stop())
          rig.ctx.close().catch(() => {})
        }
        const finish = () => {
          setStatus('idle')
          setCurrent(null)
          resolve(rig.chunks.length ? new Blob(rig.chunks, { type: rig.recorder?.mimeType || 'audio/webm' }) : null)
        }
        // Stop the recorder first and wait for its final chunk; ending the
        // tracks first can end the recorder before that data arrives.
        if (rig.recorder && rig.recorder.state !== 'inactive') {
          rig.recorder.onstop = () => {
            releaseAudio()
            finish()
          }
          rig.recorder.stop()
        } else {
          releaseAudio()
          finish()
        }
      }),
    [],
  )

  /** Resolves true once listening, false if the microphone couldn't be opened. */
  const start = useCallback(async () => {
    if (rigRef.current) return true
    setStatus('requesting')
    setError(null)
    samplesRef.current = []
    anchorsRef.current = []
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      const ctx = new AudioContext()
      await ctx.resume()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      ctx.createMediaStreamSource(stream).connect(analyser)
      const tracker = createPitchTracker({ bufferSize: analyser.fftSize })
      const buffer = new Float32Array(analyser.fftSize)

      let recorder = null
      const chunks = []
      let recordingSince = performance.now()
      if (typeof MediaRecorder !== 'undefined') {
        try {
          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : undefined
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
          recorder.ondataavailable = (event) => {
            if (event.data.size) chunks.push(event.data)
          }
          recorder.onerror = (event) => console.warn('MediaRecorder error', event.error ?? event)
          recorder.onstart = () => {
            recordingSince = performance.now()
          }
          recorder.start(250)
          recordingSince = performance.now()
        } catch (err) {
          console.warn('MediaRecorder unavailable, pitch tracking only', err)
        }
      }

      const rig = { stream, ctx, analyser, buffer, tracker, raf: 0, recorder, chunks, lastUi: 0, lastAnchor: -Infinity }
      rigRef.current = rig
      const tick = () => {
        if (rigRef.current !== rig) return
        analyser.getFloatTimeDomainData(buffer)
        const result = tracker.analyze(buffer, ctx.sampleRate)
        const now = performance.now()
        if (now - rig.lastAnchor >= ANCHOR_INTERVAL_MS) {
          const playbackTime = getTimeRef.current()
          if (playbackTime !== null) {
            rig.lastAnchor = now
            anchorsRef.current.push([(now - recordingSince) / 1000, playbackTime])
          }
        }
        if (result) {
          const time = getTimeRef.current()
          const sample = { ...result, time, noteName: midiToNoteName(result.midi) }
          if (time !== null) {
            samplesRef.current.push(sample)
            onSampleRef.current?.(sample)
          }
          if (now - rig.lastUi > UI_INTERVAL_MS) {
            rig.lastUi = now
            setCurrent(sample)
          }
        } else if (now - rig.lastUi > UI_INTERVAL_MS) {
          rig.lastUi = now
          setCurrent(null)
        }
        rig.raf = requestAnimationFrame(tick)
      }
      rig.raf = requestAnimationFrame(tick)
      setStatus('listening')
      return true
    } catch (err) {
      console.error(err)
      setError(err.message || 'Microphone unavailable.')
      setStatus('error')
      return false
    }
  }, [])

  useEffect(() => () => {
    stop()
  }, [stop])

  const getSamples = useCallback(() => samplesRef.current, [])
  const getAnchors = useCallback(() => anchorsRef.current, [])

  return { status, error, current, start, stop, getSamples, getAnchors }
}
