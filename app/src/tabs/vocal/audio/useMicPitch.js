import { microphoneError } from '../../../audio/capture/microphoneError.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createDynamicsTracker } from './dynamics.js'
import { createPitchTracker, midiToNoteName } from './pitchDetector.js'
import { setMicLive } from '../feedback/sfx.js'

const UI_INTERVAL_MS = 50

/**
 * Microphone → pitch samples, entirely client-side (live audio never leaves
 * the device; see README architecture rules). Every analysed frame becomes
 * { time, frequency, midi, clarity, noteName } where `time` comes from
 * `getTime()` — the playback clock — so samples line up with the score.
 * A MediaRecorder runs alongside and yields a compressed webm/opus Blob on
 * stop(), the shape the backend's uploadRecording expects.
 * `dynamics` is how loud the singing is and which way it is going
 * ({ db, trend }, audio/dynamics.js), or null while nothing is sung.
 */
export function useMicPitch({ getTime, onSample, onRecordingFrame }) {
  const [status, setStatus] = useState('idle') // idle | requesting | listening | error
  const [error, setError] = useState(null)
  const [current, setCurrent] = useState(null)
  const [dynamics, setDynamics] = useState(null)
  const rigRef = useRef(null)
  const samplesRef = useRef([])
  const getTimeRef = useRef(getTime)
  const onSampleRef = useRef(onSample)
  const onRecordingFrameRef = useRef(onRecordingFrame)

  useEffect(() => {
    getTimeRef.current = getTime
    onSampleRef.current = onSample
    onRecordingFrameRef.current = onRecordingFrame
  }, [getTime, onSample, onRecordingFrame])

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
          setMicLive(false)
          setStatus('idle')
          setCurrent(null)
          setDynamics(null)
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
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs a secure (HTTPS) page in a current browser.')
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
      let recordingStart = null
      const chunks = []
      if (typeof MediaRecorder !== 'undefined') {
        try {
          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : undefined
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
          recorder.ondataavailable = (event) => {
            if (event.data.size) chunks.push(event.data)
          }
          recorder.onerror = (event) => console.warn('MediaRecorder error', event.error ?? event)
          recordingStart = performance.now()
          recorder.start(250)
        } catch (err) {
          console.warn('MediaRecorder unavailable, pitch tracking only', err)
        }
      }

      const loudness = createDynamicsTracker()
      const rig = { stream, ctx, analyser, buffer, tracker, raf: 0, recorder, chunks, lastUi: 0 }
      rigRef.current = rig
      const tick = () => {
        if (rigRef.current !== rig) return
        analyser.getFloatTimeDomainData(buffer)
        const result = tracker.analyze(buffer, ctx.sampleRate)
        const now = performance.now()
        if (recordingStart !== null && onRecordingFrameRef.current) {
          const time = getTimeRef.current()
          if (time !== null) onRecordingFrameRef.current((now - recordingStart) / 1000, time)
        }
        if (result) {
          // On the wall clock: the score clock stands still between runs.
          const level = loudness.push(now / 1000, result.rms)
          const time = getTimeRef.current()
          const sample = { ...result, time, noteName: midiToNoteName(result.midi) }
          if (time !== null) {
            samplesRef.current.push(sample)
            onSampleRef.current?.(sample)
          }
          if (now - rig.lastUi > UI_INTERVAL_MS) {
            rig.lastUi = now
            setCurrent(sample)
            setDynamics(level)
          }
        } else if (now - rig.lastUi > UI_INTERVAL_MS) {
          rig.lastUi = now
          setCurrent(null)
          setDynamics(loudness.read(now / 1000))
        }
        rig.raf = requestAnimationFrame(tick)
      }
      rig.raf = requestAnimationFrame(tick)
      setMicLive(true)
      setStatus('listening')
      return true
    } catch (err) {
      console.error(err)
      setError(microphoneError(err))
      setStatus('error')
      return false
    }
  }, [])

  useEffect(() => () => {
    stop()
  }, [stop])

  const getSamples = useCallback(() => samplesRef.current, [])

  return { status, error, current, dynamics, start, stop, getSamples }
}
