import * as Tone from 'tone'

/**
 * Score time on the one Transport (F6), at any tempo (F37).
 *
 * Everything is scheduled in score seconds — the times in the score model —
 * as if the Transport ran at BASE_BPM; tempo then scales Transport.bpm, so
 * notes, cursor and metronome slow down together. Score time therefore lives
 * in Transport *ticks*: never read or write Transport.seconds (wall-clock
 * time at the current bpm) and never hand schedule()/Part a plain seconds
 * value, which Tone converts at whatever bpm is current at that moment.
 */

export const BASE_BPM = 120

/** Ticks per score second: PPQ ticks a quarter note, BASE_BPM / 60 quarters a second. */
export function ticksPerScoreSecond(ppq = Tone.Transport.PPQ) {
  return (ppq * BASE_BPM) / 60
}

/** A score time as Tone transport time, in whole ticks ("12.5i" would be read as seconds). */
export function scoreTicks(seconds) {
  return `${Math.round(seconds * ticksPerScoreSecond())}i`
}

/** Where the Transport is now, in score seconds. */
export function getScoreSeconds() {
  return Tone.Transport.getTicksAtTime(Tone.Transport.now()) / ticksPerScoreSecond()
}

/**
 * Where the Transport is in what's actually *heard*, in score seconds: Tone
 * schedules `lookAhead` (~0.1 s) ahead of the audio and the device adds its
 * output latency, so getScoreSeconds() runs that far ahead of the speaker.
 * For the playhead, which should sit on the note you hear.
 */
export function getHeardScoreSeconds() {
  const context = Tone.getContext()
  const latency = context.rawContext?.outputLatency
  const at = context.currentTime - (Number.isFinite(latency) && latency > 0 && latency < 0.5 ? latency : 0)
  return Math.max(0, Tone.Transport.getTicksAtTime(Math.max(0, at)) / ticksPerScoreSecond())
}

export function setScoreSeconds(seconds) {
  Tone.Transport.ticks = Math.round(seconds * ticksPerScoreSecond())
}

/**
 * Transport.stop(), safely. Tone's stop() on a Transport that is already
 * stopped "cancels the previous stop" (TickSource.stop), so the clock counts
 * the gap since then as played and fires every scheduled note in it at once
 * — a blast of the whole score when a part switch rebuilds playback after a
 * play and stop. So: stop only a running Transport, and cancel a start still
 * pending (a count-in, `pendingStartAt` in audio-clock seconds) by stopping
 * at that very moment, which drops the start without reopening the past.
 */
export function stopTransport(pendingStartAt = null) {
  const transport = Tone.getTransport()
  if (transport.state !== 'stopped') transport.stop()
  else if (pendingStartAt != null && pendingStartAt > transport.now()) transport.stop(pendingStartAt)
}

/** 1 = written tempo, 0.5 = half speed. */
export function setTempoRate(rate) {
  Tone.Transport.bpm.value = BASE_BPM * rate
}
