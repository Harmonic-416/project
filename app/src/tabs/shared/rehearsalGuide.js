import { songTimeAt } from '../guitar/song/follow/recordingTiming.js'

const beatSeconds = 60 / 100
export const guideDuration = 32 * beatSeconds
export const guideVersion = 'ode-to-joy:100:v1'

export const guideFingerprint = {
  guitar: '0e15bf76da119bc5d14775d6f75adb78785523a074b94e09abdbfaa24092ee63',
  voice: '2d70197065611a7777a8ed7530d573447578ed51b662881ac015e77ad7db6d47',
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function scheduleClicks(context, countIn, beats) {
  for (let beat = 0; beat < beats; beat++) {
    const time = countIn + beat * beatSeconds
    const click = context.createOscillator()
    const gain = context.createGain()
    click.frequency.value = beat % 4 === 0 ? 1200 : 750
    gain.gain.setValueAtTime(0.18, time)
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045)
    click.connect(gain).connect(context.destination)
    click.start(time)
    click.stop(time + 0.05)
  }
}

export async function recordRehearsalGuide(signal, onRecording, { duration = guideDuration, loadGuide, onScoreTime } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
    throw new Error('Guide recording is unavailable in this browser.')
  }
  const context = new AudioContext()
  let stream
  let recorder
  try {
    await context.resume()
    const guide = loadGuide ? await loadGuide(context, signal) : null
    signal.throwIfAborted()
    const takeDuration = duration || guide?.buffer.duration
    if (!Number.isFinite(takeDuration) || takeDuration < 0.25 || takeDuration > 1800) {
      throw new Error('This recording is too short or too long to use as a guide.')
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    signal.throwIfAborted()

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : undefined
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks = []
    const started = new Promise((resolve) => {
      recorder.addEventListener('start', () => resolve(context.currentTime), { once: true })
    })
    const result = new Promise((resolve, reject) => {
      recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data) })
      recorder.addEventListener('error', () => reject(new Error('The microphone recording was interrupted.')), { once: true })
      recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type: recorder.mimeType })), { once: true })
    })
    const cancel = () => {
      if (recorder.state !== 'inactive') recorder.stop()
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      recorder.start()
      const recordingStart = await Promise.race([started, result.then(() => { throw new Error('The recording stopped before the guide started.') })])
      signal.throwIfAborted()
      const countIn = context.currentTime + 0.1
      const songStart = countIn + 4 * beatSeconds
      scheduleClicks(context, countIn, guide ? 4 : 36)
      if (guide) {
        const backing = context.createBufferSource()
        backing.buffer = guide.buffer
        backing.connect(context.destination)
        backing.start(songStart, guide.offset, takeDuration)
      }
      onRecording()
      const end = songStart + takeDuration + 0.2
      let nextUpdate = 0
      while (context.currentTime < end) {
        const elapsed = Math.min(takeDuration, Math.max(0, context.currentTime - songStart))
        if (context.currentTime >= songStart && elapsed >= nextUpdate) {
          onScoreTime?.(songTimeAt(guide?.timing, elapsed + (guide?.offset ?? 0)) ?? elapsed)
          nextUpdate = elapsed + 0.04
        }
        const stoppedEarly = await Promise.race([delay(60).then(() => false), result.then(() => true)])
        signal.throwIfAborted()
        if (stoppedEarly || context.state !== 'running' || stream.getAudioTracks().some((track) => track.readyState !== 'live')) {
          throw new Error('The guide or microphone stopped early. Record the full guide again.')
        }
      }
      recorder.stop()
      const blob = await result
      signal.throwIfAborted()
      if (!blob.size) throw new Error('No audio was recorded. Check your microphone and try again.')
      const offset = Number((songStart - recordingStart).toFixed(3))
      const recordingEnd = Number((offset + takeDuration).toFixed(3))
      const decoded = await context.decodeAudioData(await blob.arrayBuffer())
      signal.throwIfAborted()
      if (decoded.duration < recordingEnd) throw new Error('The recording ended before the guide finished.')
      const samples = decoded.getChannelData(0).subarray(Math.ceil(offset * decoded.sampleRate), Math.floor(recordingEnd * decoded.sampleRate))
      if (!samples.some((sample) => Math.abs(sample) >= 0.001)) {
        throw new Error('No audio was heard during the song. Check your microphone and try again.')
      }
      return { blob, timing: [[offset, 0], [recordingEnd, takeDuration]] }
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    stream?.getTracks().forEach((track) => track.stop())
    await context.close()
  }
}
