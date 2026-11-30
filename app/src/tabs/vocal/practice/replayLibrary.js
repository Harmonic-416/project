import { midiToNoteName } from '../audio/pitchDetector.js'
import { barAt } from '../notation/scoreModel.js'
import { noteDistanceCents } from './practiceLogic.js'

/**
 * Pure logic behind the replay library and "record from a spot" (no DOM, no
 * audio graph), unit-tested in Node:
 *
 *  - an **attempt** is the singer's current result for the practised line:
 *    one verdict per melody note plus the pitch trace, built up from one or
 *    more **takes** (a full run, or a re-recording of a few bars);
 *  - mergeTake() folds a take into an attempt: only the notes the take
 *    covered are re-judged, everything else keeps its verdict;
 *  - updateSpots() groups the notes that went badly into short bar ranges
 *    ("Bars 12–14 · flat on the held G4") and follows each one from open to
 *    improved to resolved as later takes fix it.
 *
 * Times are score seconds throughout (see playback/scoreClock.js), so a take
 * sung at a slowed tempo merges like any other. `melody` is practiceLogic's
 * melodyLine(): ascending by time, each entry carrying `index` into
 * scoreModel.notes.
 */

/** What can be wrong with a note, worst first (ties in a spot's dominant kind go to the earlier one). */
export const SPOT_KINDS = ['missed', 'flat', 'sharp', 'unsteady']

export const DEFAULT_JUDGING = {
  // Sung at all? The Trouble spots rule (createTroubleTracker), plus minOwnSeconds below.
  toleranceCents: 100,
  minFrames: 3,
  graceSeconds: 0.2,
  // Sung, but off: the note's median pitch is this far from the target…
  offPitchCents: 30,
  // …or it wanders this much around its own median (mean absolute deviation), given enough frames to tell.
  unsteadyCents: 30,
  unsteadyMinFrames: 8,
  // Notes at least this long must have been sung on the note itself, not only in the grace around it.
  minOwnSeconds: 0.15,
}

const EPSILON = 1e-6
// Spots longer than this are split, so each stays short enough to loop and re-sing.
const MAX_SPOT_BARS = 4
// A note counts as "held" when it is this many times the line's typical note length.
const HELD_FACTOR = 1.75

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** First index in `samples` (ascending by time) at or after `time`. */
function lowerBound(samples, time) {
  let lo = 0
  let hi = samples.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (samples[mid].time < time) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * One melody note against a take's pitch samples (ascending by time):
 * { kind: 'ok' | 'missed' | 'flat' | 'sharp' | 'unsteady', cents, spread, frames }.
 * `cents` is the median distance from the note (octave folded, negative = flat)
 * over the frames that were on the note; null when it was missed.
 */
export function judgeNote(note, samples, options = {}) {
  const o = { ...DEFAULT_JUDGING, ...options }
  const windowStart = note.time - o.graceSeconds
  const windowEnd = note.time + note.duration + o.graceSeconds
  const inWindow = []
  const inNote = []
  for (let i = lowerBound(samples, windowStart); i < samples.length && samples[i].time <= windowEnd; i += 1) {
    const cents = noteDistanceCents(samples[i].midi, note.midi)
    if (Math.abs(cents) > o.toleranceCents) continue
    inWindow.push(cents)
    if (samples[i].time >= note.time && samples[i].time <= note.time + note.duration) inNote.push(cents)
  }
  // The grace also lets in the end of the note before and the start of the
  // one after; a semitone neighbour would pass for this note sung a semitone
  // off. So a note long enough to catch must have a frame of its own.
  const silent = note.duration >= o.minOwnSeconds && !inNote.length
  if (inWindow.length < o.minFrames || silent) return { kind: 'missed', cents: null, spread: null, frames: inNote.length }

  // Judge the pitch on the note itself; the grace on either side is where slides in and out live.
  const frames = inNote.length >= o.minFrames ? inNote : inWindow
  const cents = median(frames)
  const spread = frames.reduce((sum, c) => sum + Math.abs(c - cents), 0) / frames.length
  let kind = 'ok'
  if (cents < -o.offPitchCents) kind = 'flat'
  else if (cents > o.offPitchCents) kind = 'sharp'
  else if (frames.length >= o.unsteadyMinFrames && spread > o.unsteadyCents) kind = 'unsteady'
  return { kind, cents, spread, frames: frames.length }
}

/**
 * Whether a take over [from, to) covers a note: it starts inside the range
 * and at least half of it was reached. A note the singer never got to (Stop
 * pressed early, or singing from bar 5) is left alone rather than marked missed.
 */
export function takeCovers(note, from, to) {
  return note.time >= from - EPSILON && note.time + note.duration / 2 < to
}

/** A fresh attempt with nothing judged yet. */
export function emptyAttempt() {
  return { samples: [], verdicts: {}, takes: [], revision: 0 }
}

/**
 * Fold a take into an attempt and return the new attempt (the old one is
 * left untouched). `take` is { from, to, samples } in score seconds, plus
 * anything the caller wants kept with it (its recording, say).
 *
 *  - Notes the take covers get a fresh verdict from the take's own samples;
 *    every other note keeps the verdict it had.
 *  - The pitch trace keeps its samples outside [from, to) and takes the new
 *    ones inside it.
 *  - Takes that no longer own any note's verdict are dropped, so their
 *    recordings can be freed.
 *
 * `verdicts` is keyed by scoreModel note index: { kind, cents, spread, frames, take }.
 */
export function mergeTake(attempt, melody, take, options) {
  const base = attempt ?? emptyAttempt()
  const id = base.takes.reduce((max, t) => Math.max(max, t.id), 0) + 1
  const { samples: raw = [], from = 0, ...rest } = take
  const to = take.to ?? Infinity
  const sung = raw.filter((s) => s.time !== null && Number.isFinite(s.time)).sort((a, b) => a.time - b.time)

  const verdicts = { ...base.verdicts }
  let judged = 0
  for (const note of melody) {
    if (!takeCovers(note, from, to)) continue
    verdicts[note.index] = { ...judgeNote(note, sung, options), take: id }
    judged += 1
  }

  const samples = [
    ...base.samples.filter((s) => s.time < from || s.time >= to),
    ...sung.filter((s) => s.time >= from && s.time < to),
  ].sort((a, b) => a.time - b.time)

  const owners = new Set(Object.values(verdicts).map((v) => v.take))
  const takes = [...base.takes, { ...rest, id, from, to, judged }].filter((t) => owners.has(t.id))
  return { samples, verdicts, takes, revision: base.revision + 1 }
}

/** Counts for the result line: { total, judged, sung, missed, offPitch }; `sung` includes the off-pitch ones. */
export function summarize(attempt, melody) {
  const summary = { total: melody.length, judged: 0, sung: 0, missed: 0, offPitch: 0 }
  for (const note of melody) {
    const verdict = attempt?.verdicts[note.index]
    if (!verdict) continue
    summary.judged += 1
    if (verdict.kind === 'missed') summary.missed += 1
    else summary.sung += 1
    if (verdict.kind !== 'missed' && verdict.kind !== 'ok') summary.offPitch += 1
  }
  return summary
}

/** How bad one verdict is, 0 (fine) to 1 (missed). */
export function noteSeverity(verdict, { toleranceCents = DEFAULT_JUDGING.toleranceCents } = {}) {
  if (!verdict || verdict.kind === 'ok') return 0
  if (verdict.kind === 'missed') return 1
  if (verdict.kind === 'unsteady') return 0.4
  return Math.min(1, Math.abs(verdict.cents) / toleranceCents)
}

function levelFor(severity) {
  if (severity >= 0.5) return 'high'
  if (severity >= 0.2) return 'medium'
  return 'low'
}

/** The problems a bar range holds right now, with the spot fields that follow from them. */
function measure(range, attempt, melody) {
  const notes = melody.filter((n) => n.time >= range.from - EPSILON && n.time < range.to - EPSILON)
  const problems = []
  let weight = 0
  for (const note of notes) {
    const verdict = attempt.verdicts[note.index]
    if (!verdict || verdict.kind === 'ok') continue
    problems.push({ index: note.index, kind: verdict.kind, cents: verdict.cents, midi: note.midi, duration: note.duration })
    weight += noteSeverity(verdict)
  }
  const counts = {}
  for (const p of problems) counts[p.kind] = (counts[p.kind] ?? 0) + 1
  const kind = SPOT_KINDS.reduce((best, k) => ((counts[k] ?? 0) > (counts[best] ?? 0) ? k : best), SPOT_KINDS[0])
  const severity = notes.length ? weight / notes.length : 0
  return {
    noteIndices: notes.map((n) => n.index),
    problems,
    kind: problems.length ? kind : null,
    severity,
    level: levelFor(severity),
  }
}

const KIND_PHRASE = {
  missed: (what) => `missed ${what}`,
  flat: (what) => `flat on ${what}`,
  sharp: (what) => `sharp on ${what}`,
  unsteady: (what) => `unsteady on ${what}`,
}
const KIND_COUNT = { missed: 'missed', flat: 'flat', sharp: 'sharp', unsteady: 'unsteady' }

/** "flat on the held G4 (−38¢)", "3 notes missed", "2 flat, 1 missed". */
export function describeProblems(problems, typicalDuration = 0) {
  if (!problems.length) return ''
  if (problems.length === 1) {
    const [p] = problems
    const held = typicalDuration > 0 && p.duration >= typicalDuration * HELD_FACTOR
    const name = midiToNoteName(p.midi)
    const what = held ? `the held ${name}` : name
    const cents = p.kind === 'flat' || p.kind === 'sharp' ? ` (${p.cents > 0 ? '+' : '−'}${Math.round(Math.abs(p.cents))}¢)` : ''
    return `${KIND_PHRASE[p.kind](what)}${cents}`
  }
  const counts = SPOT_KINDS.map((k) => [k, problems.filter((p) => p.kind === k).length]).filter(([, n]) => n)
  if (counts.length === 1) return `${counts[0][1]} notes ${KIND_COUNT[counts[0][0]]}`
  return counts
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${n} ${KIND_COUNT[k]}`)
    .join(', ')
}

export function barsLabel(firstBar, lastBar) {
  return firstBar === lastBar ? `Bar ${firstBar}` : `Bars ${firstBar}–${lastBar}`
}

function statusFor(spot) {
  if (!spot.problems.length) return 'resolved'
  return spot.severity < spot.baseline.severity - EPSILON ? 'improved' : 'open'
}

/**
 * The replay library after a take: `previous` spots re-measured against the
 * attempt as it now stands, plus new spots for problems outside all of them.
 *
 * A spot is a fixed bar range once it exists (so the list doesn't reshuffle
 * under the singer): { id, firstBar, lastBar, from, to, label, noteIndices,
 * problems, kind, severity, level, detail, status, baseline, tries }.
 *
 *  - `from`/`to` are the bar lines around it, in score seconds: what gets
 *    played, looped and re-recorded.
 *  - `status`: 'open'; 'improved' once it is less bad than when it was
 *    found; 'resolved' when no problem is left in it. A later take that
 *    breaks it again puts it back to 'open' / 'improved'.
 *  - `baseline` is how it was first found ({ severity, detail, problems: n }),
 *    kept so a resolved spot can still say what it was.
 *  - `tries` counts the takes that went over it since.
 *
 * `score` is { measureTimes, duration } from the score model. `take` (the
 * range just recorded, if any) only feeds `tries`.
 */
export function updateSpots(previous, attempt, melody, score, take = null) {
  const { measureTimes = [], duration = 0 } = score
  const end = Math.max(duration, ...melody.map((n) => n.time + n.duration), 0)
  const typical = melody.length ? median(melody.map((n) => n.duration)) : 0
  const barStart = (bar) => measureTimes[bar - 1] ?? 0
  const barEnd = (bar) => measureTimes[bar] ?? end

  const spots = (previous ?? []).map((spot) => {
    const measured = measure(spot, attempt, melody)
    const retried = take && take.from < spot.to - EPSILON && (take.to ?? Infinity) > spot.from + EPSILON
    const next = {
      ...spot,
      ...measured,
      detail: describeProblems(measured.problems, typical),
      tries: spot.tries + (retried ? 1 : 0),
    }
    return { ...next, status: statusFor(next) }
  })

  // Problems no existing spot holds, by bar; runs of adjoining bars become one spot.
  const claimed = new Set(spots.flatMap((s) => s.noteIndices))
  const bars = new Set()
  for (const note of melody) {
    const verdict = attempt.verdicts[note.index]
    if (!verdict || verdict.kind === 'ok' || claimed.has(note.index)) continue
    bars.add(barAt(measureTimes, note.time))
  }
  const taken = (bar) => spots.some((s) => bar >= s.firstBar && bar <= s.lastBar)
  const sorted = [...bars].sort((a, b) => a - b)
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1 && sorted[j + 1] - sorted[i] < MAX_SPOT_BARS && !taken(sorted[j + 1])) {
      j += 1
    }
    const firstBar = sorted[i]
    const lastBar = sorted[j]
    const range = { from: barStart(firstBar), to: barEnd(lastBar) }
    const measured = measure(range, attempt, melody)
    const detail = describeProblems(measured.problems, typical)
    spots.push({
      id: `bars-${firstBar}-${lastBar}`,
      firstBar,
      lastBar,
      ...range,
      label: barsLabel(firstBar, lastBar),
      ...measured,
      detail,
      status: 'open',
      baseline: { severity: measured.severity, detail, problems: measured.problems.length },
      tries: 0,
    })
    i = j + 1
  }
  return spots.sort((a, b) => a.from - b.from)
}

/** { open, resolved, total } for the list's heading ('improved' spots are still open). */
export function countSpots(spots) {
  const resolved = spots.filter((s) => s.status === 'resolved').length
  return { total: spots.length, resolved, open: spots.length - resolved }
}

/** The take to play back for a spot: the one that judged most of its notes (the latest on a tie), or null. */
export function takeForSpot(attempt, spot) {
  const votes = new Map()
  for (const index of spot.noteIndices) {
    const id = attempt.verdicts[index]?.take
    if (id) votes.set(id, (votes.get(id) ?? 0) + 1)
  }
  let best = null
  for (const candidate of attempt.takes) {
    const n = votes.get(candidate.id) ?? 0
    if (n && (!best || n >= best.n)) best = { take: candidate, n }
  }
  return best?.take ?? null
}

/**
 * Where a score time falls in a take's recording, in seconds from the start
 * of the audio. `anchors` are [recordingSeconds, scoreSeconds] pairs noted
 * while the take was recorded (useMicPitch), so the count-in before the
 * music, a slowed tempo and a pause are all accounted for. Null when the
 * recording never reached that part of the score.
 */
export function recordingTimeFor(anchors, scoreTime) {
  if (!anchors?.length) return null
  if (scoreTime <= anchors[0][1]) return scoreTime >= anchors[0][1] - 0.5 ? anchors[0][0] : null
  for (let i = 1; i < anchors.length; i += 1) {
    const [r0, s0] = anchors[i - 1]
    const [r1, s1] = anchors[i]
    if (scoreTime > s1 || s1 <= s0) continue
    return r0 + ((scoreTime - s0) / (s1 - s0)) * (r1 - r0)
  }
  const [lastRecording, lastScore] = anchors[anchors.length - 1]
  return scoreTime <= lastScore + 0.5 ? lastRecording : null
}

/**
 * The slice of a take's recording to play for a score range, padded a
 * little so the first consonant and the tail of the last note aren't
 * clipped: { offset, duration } in recording seconds, or null if the take
 * doesn't hold that range.
 */
export function recordingSlice(anchors, from, to, { lead = 0.15, tail = 0.3 } = {}) {
  const start = recordingTimeFor(anchors, from)
  const end = recordingTimeFor(anchors, to)
  if (start === null || end === null || end <= start) return null
  const offset = Math.max(0, start - lead)
  return { offset, duration: end + tail - offset }
}
