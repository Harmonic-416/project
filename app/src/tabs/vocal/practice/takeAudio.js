/**
 * Plays a stretch of a recorded take (the Blob useMicPitch's MediaRecorder
 * produced) for the replay library's "My take".
 *
 * A MediaRecorder file can't be cut by bytes (only its first chunk carries
 * the header, and it has no seek index), so the whole take is decoded once
 * to PCM and the passage is played out of that with a buffer source, which
 * starts and stops to the sample. Decoded takes are kept per Blob for as
 * long as the Blob itself is (a WeakMap), so dropping a take frees both.
 */

const FADE_SECONDS = 0.02

export function createTakePlayer() {
  let ctx = null
  let playing = null // { source, done }
  const decoded = new WeakMap() // Blob -> Promise<AudioBuffer>

  const context = () => {
    if (!ctx) ctx = new AudioContext()
    return ctx
  }

  const decode = (blob) => {
    if (!decoded.has(blob)) {
      const pending = blob.arrayBuffer().then((bytes) => context().decodeAudioData(bytes))
      // A failed decode isn't remembered, so the next tap tries again.
      pending.catch(() => decoded.delete(blob))
      decoded.set(blob, pending)
    }
    return decoded.get(blob)
  }

  const stop = () => {
    const current = playing
    playing = null
    if (!current) return
    current.source.onended = null
    try {
      current.source.stop()
    } catch {
      // not started yet
    }
    current.done(false)
  }

  /**
   * Play `duration` seconds of `blob` from `offset` (seconds into the
   * recording). Resolves true when it played to the end, false when it was
   * stopped or replaced first; rejects if the recording can't be decoded.
   */
  const play = async (blob, offset, duration) => {
    stop()
    const audio = context()
    await audio.resume()
    const buffer = await decode(blob)
    stop() // another play() may have started while this one was decoding
    const from = Math.min(Math.max(0, offset), buffer.duration)
    const length = Math.max(0, Math.min(duration, buffer.duration - from))
    if (!length) return false

    const source = audio.createBufferSource()
    source.buffer = buffer
    // Short fades, so cutting into the middle of a sound doesn't click.
    const gain = audio.createGain()
    const at = audio.currentTime + 0.03
    const fade = Math.min(FADE_SECONDS, length / 2)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(1, at + fade)
    gain.gain.setValueAtTime(1, at + length - fade)
    gain.gain.linearRampToValueAtTime(0, at + length)
    source.connect(gain).connect(audio.destination)

    return new Promise((resolve) => {
      playing = { source, done: resolve }
      source.onended = () => {
        if (playing?.source === source) playing = null
        resolve(true)
      }
      source.start(at, from, length)
    })
  }

  const dispose = () => {
    stop()
    ctx?.close().catch(() => {})
    ctx = null
  }

  return { play, stop, dispose }
}
