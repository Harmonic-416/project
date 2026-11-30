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

export function setScoreSeconds(seconds) {
  Tone.Transport.ticks = Math.round(seconds * ticksPerScoreSecond())
}

/** 1 = written tempo, 0.5 = half speed. */
export function setTempoRate(rate) {
  Tone.Transport.bpm.value = BASE_BPM * rate
}

// The audio clock's offset from performance.now() is re-read every frame; a reading
// further than this (s) from the smoothed one is a real jump (the context resumed after
// a suspend), not callback jitter, and is taken as is.
const AUDIO_CLOCK_JUMP_SECONDS = 0.05
// How much of each frame's reading the smoothed offset takes in.
const AUDIO_CLOCK_SMOOTHING = 0.05

/**
 * A clock for drawing the playhead: the score time being *heard*, read once
 * an animation frame (components/scorePlayhead.js). It is the one Transport,
 * read at a different instant from getScoreSeconds():
 *
 * - getScoreSeconds() reads the Transport at Tone.Transport.now(), the
 *   scheduling time, `lookAhead` (~0.1 s) ahead of the speaker. Here it is
 *   read at the audio context's current time less its base latency, which
 *   is what is coming out now, so the line sits on the note being heard.
 * - AudioContext.currentTime moves in audio-callback steps (several ms), so
 *   frame by frame it would make the line stutter. Its offset from
 *   performance.now() is smoothed instead, and the Transport read at
 *   performance.now() plus that offset: the same time, moving evenly.
 *
 * `at` is the animation frame's timestamp (performance.now() ms), so every
 * frame is placed at its own start time and the steps between frames come
 * out even; without it, now.
 *
 * Reading the Transport this way keeps everything it does: the tempo
 * control (bpm), pause, seek, loop wrap and the count-in (before its start
 * the Transport reports where it will start) all come out of one call.
 * Each glide makes its own clock, so a fresh smoothing state starts with it.
 */
export function createAudibleClock() {
  let offset = null
  return (at) => {
    const context = Tone.getContext()
    const now = performance.now() / 1000
    const latency = Math.min(0.5, Math.max(0, context.rawContext?.baseLatency || 0))
    const sample = context.currentTime - latency - now
    if (offset === null || Math.abs(sample - offset) > AUDIO_CLOCK_JUMP_SECONDS) offset = sample
    else offset += (sample - offset) * AUDIO_CLOCK_SMOOTHING
    const when = Number.isFinite(at) ? at / 1000 : now
    return Tone.Transport.getTicksAtTime(Math.max(0, when + offset)) / ticksPerScoreSecond()
  }
}
