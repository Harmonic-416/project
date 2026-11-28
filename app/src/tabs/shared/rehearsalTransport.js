// All sources use one AudioContext clock. A seek reschedules the whole mix;
// changing the muted contributor only changes the gains on the current sources.
export function createRehearsalTransport(context, tracks, duration) {
  let position = 0
  let startedAt = null
  const level = 0.85 / tracks.length
  const channels = tracks.map((track) => {
    const gain = context.createGain()
    gain.gain.value = level
    gain.connect(context.destination)
    return { ...track, gain, source: null }
  })

  function currentPosition() {
    return startedAt === null
      ? position
      : Math.min(duration, position + Math.max(0, context.currentTime - startedAt))
  }

  function pause() {
    position = currentPosition()
    startedAt = null
    for (const channel of channels) {
      if (!channel.source) continue
      channel.source.stop()
      channel.source.disconnect()
      channel.source = null
    }
  }

  function play() {
    if (startedAt !== null) return
    if (position >= duration) position = 0
    startedAt = context.currentTime + 0.03
    for (const channel of channels) {
      const from = channel.offset + position
      const length = Math.min(duration - position, channel.buffer.duration - from)
      if (length <= 0) continue
      const source = context.createBufferSource()
      source.buffer = channel.buffer
      source.connect(channel.gain)
      source.start(startedAt, from, length)
      channel.source = source
    }
  }

  return {
    play,
    pause,
    currentPosition,
    seek(seconds) {
      const resume = startedAt !== null
      pause()
      position = Math.max(0, Math.min(duration, seconds))
      if (resume && position < duration) play()
    },
    mute(userId) {
      for (const channel of channels) {
        const gain = channel.gain.gain
        const now = context.currentTime
        gain.cancelScheduledValues(now)
        gain.setTargetAtTime(channel.userId === userId ? 0 : level, now, 0.005)
      }
    },
    dispose() {
      pause()
      for (const channel of channels) channel.gain.disconnect()
    },
  }
}

export async function loadRehearsalTrack(context, bucket, track, duration, signal) {
  const { data, error } = await bucket.createSignedUrl(track.recording_path, 60)
  if (error) throw error
  const response = await fetch(data.signedUrl, { signal })
  if (!response.ok) throw new Error('Recording unavailable.')
  const buffer = await context.decodeAudioData(await response.arrayBuffer())
  signal.throwIfAborted()
  if (duration !== null && buffer.duration < track.recording_offset + duration - 0.12) {
    throw new Error('Recording does not cover the full arrangement.')
  }
  return { userId: track.user_id, buffer, offset: track.recording_offset }
}
