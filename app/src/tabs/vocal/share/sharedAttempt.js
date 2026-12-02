import { centsOff, classifyCents, findActiveNote } from '../audio/pitchDetector.js'
import { createTroubleTracker, melodyLine } from '../practice/practiceLogic.js'

/**
 * Pure helpers for shared attempts (no DOM, no Supabase), unit-tested in
 * Node: the compact pitch trace that gets stored, per-note verdicts, song
 * fingerprints and the share link itself.
 */

/** Must match MAX_TRACE_SAMPLES in src/lib/attempts.ts (and the DB check). */
export const MAX_TRACE_SAMPLES = 30000

/** Pitch samples ({ time, midi }) → [[seconds, midi], ...], rounded, capped. */
export function toTrace(samples) {
  const trace = []
  for (const sample of samples) {
    if (trace.length >= MAX_TRACE_SAMPLES) break
    if (sample.time === null || !Number.isFinite(sample.time) || !Number.isFinite(sample.midi)) continue
    trace.push([Math.round(sample.time * 1000) / 1000, Math.round(sample.midi * 100) / 100])
  }
  return trace
}

export function fromTrace(trace) {
  return trace.map(([time, midi]) => ({ time, midi }))
}

/** Colour class for one sample against the practised part (same rule as the live trace). */
export function sampleVerdict(sample, sortedMelody) {
  const target = findActiveNote(sortedMelody, sample.time)
  return target ? classifyCents(centsOff(sample.midi, target.midi)) : 'rest'
}

/**
 * Which notes of the practised part (part 0 of the rendered score) were sung,
 * judged after the fact with the Trouble spots rule. Entries keep `index`
 * into scoreModel.notes so they can be marked on the score.
 */
export function judgeNotes(samples, scoreNotes) {
  const melody = melodyLine(scoreNotes)
  const tracker = createTroubleTracker(melody)
  for (const sample of samples) tracker.addSample(sample)
  const { hit, missed } = tracker.collect(Infinity)
  return { hit, missed, total: melody.length, verdicts: noteVerdicts(melody, hit, missed) }
}

/**
 * Per note of `melody`, in order: 'hit', 'miss', or null where the run
 * didn't judge it. Saved with the attempt (shared_attempt.verdicts), so its
 * history can say how many notes were hit without the score at hand.
 */
export function noteVerdicts(melody, hit, missed) {
  const hits = new Set(hit)
  const misses = new Set(missed)
  return melody.map((note) => (hits.has(note) ? 'hit' : misses.has(note) ? 'miss' : null))
}

/** SHA-256 of the song file as lowercase hex: two copies of the same file match. */
export async function fingerprintBytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const ATTEMPT_PARAM = 'attempt'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const INSTRUMENT_PARAM = 'instrument'

/**
 * The share link, into the app the attempt belongs to: /vocal for a sung
 * attempt, /guitar for a guitar one. A guitar link also keeps saying so in its
 * query, so it still opens Guitar after the bare address forwards it
 * (shell/appRoute.js), which is how links from before the split keep working.
 */
export function shareUrlFor(id, origin, instrument = 'voice') {
  return instrument === 'guitar'
    ? `${origin}/guitar?${ATTEMPT_PARAM}=${id}&${INSTRUMENT_PARAM}=guitar`
    : `${origin}/vocal?${ATTEMPT_PARAM}=${id}`
}

/** The shared-attempt id in a link, or null. */
export function readSharedAttemptId(href) {
  try {
    const id = new URL(href).searchParams.get(ATTEMPT_PARAM)
    return id && UUID.test(id) ? id.toLowerCase() : null
  } catch {
    return null
  }
}

/** Which tab a share link is for: 'guitar' or 'voice'. */
export function readSharedAttemptInstrument(href) {
  try {
    return new URL(href).searchParams.get(INSTRUMENT_PARAM) === 'guitar' ? 'guitar' : 'voice'
  } catch {
    return 'voice'
  }
}
