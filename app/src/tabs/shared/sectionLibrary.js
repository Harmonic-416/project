/**
 * The practice library (change: add-vocal-segment-library): the bars a singer
 * keeps coming back to, across every song. A section is saved from a take's
 * trouble spot or from a selection by hand, and every time the singer records
 * exactly that passage again its score joins the section's history, so the
 * library can say how it is going and put the worst first.
 *
 * Pure: no storage, no React. The store (sectionStore.js) keeps sections in
 * this browser signed out and on the account signed in (migration 0029); the
 * same shape goes both ways.
 *
 *   section: {
 *     id, instrument: 'voice' | 'guitar',
 *     songFingerprint, songId (catalog, or null), songTitle,
 *     partId, partName (null on a one-part score),
 *     first, last        — printed bar numbers, inclusive (a pickup is 0)
 *     name, note         — "Bars 12–16 · Tenor 1 · flat on A4" and its "flat on A4"
 *     source: 'take' | 'manual',
 *     scores: [{ at: epoch ms, score: 0–100 }] — oldest first, the latest MAX_SCORES
 *     timesPractised     — every take of this passage, also those dropped from `scores`
 *     masteredAt: epoch ms | null, createdAt: epoch ms
 *   }
 *
 * The score is the share of the passage's notes that landed (the same verdict
 * the staff and the take summary's stars use), 0–100.
 */

import { spotLabel } from '../vocal/practice/takeSummary.js'

/** Scores kept per section (the sparkline and best come from these; timesPractised counts all). */
export const MAX_SCORES = 20
/** A take at or above this counts as sung well. */
export const MASTERY_SCORE = 90
/** Sung well this many times, the section can be marked mastered. */
export const MASTERY_TAKES = 3
/** Points shown in the library's trend line. */
export const TREND_POINTS = 8

const round1 = (n) => Math.round(n * 10) / 10

/** Two sections are the same passage: same song file, part and bars. */
export function samePassage(a, b) {
  return (
    a.songFingerprint === b.songFingerprint &&
    (a.partId ?? null) === (b.partId ?? null) &&
    a.first === b.first &&
    a.last === b.last &&
    (a.instrument ?? 'voice') === (b.instrument ?? 'voice')
  )
}

/**
 * "Bars 12–16 · Tenor 1 · flat on A4": the bars, the part when the score has
 * several, and what went wrong when a take said so.
 */
export function sectionName({ first, last, partName = null, note = null }) {
  return [spotLabel(first, last), partName, note].filter(Boolean).join(' · ')
}

/**
 * What a take's trouble spot says went wrong, in a few words for the name:
 * "flat on A4", "sharp", "not heard", "unsteady". `spot` is a takeSummary
 * spot ({ direction, worstNote }); `noteName` names a MIDI number.
 */
export function spotNote(spot, noteName) {
  const at = spot.worstNote !== null && spot.worstNote !== undefined ? ` on ${noteName(spot.worstNote)}` : ''
  if (spot.direction === 'flat') return `flat${at}`
  if (spot.direction === 'sharp') return `sharp${at}`
  if (spot.direction === 'mixed') return `unsteady${at}`
  if (spot.direction === 'silent') return 'not heard'
  return null
}

/** A new section. `score`, when given, is how the passage went in the take it came from. */
export function makeSection({
  id,
  instrument = 'voice',
  songFingerprint,
  songId = null,
  songTitle = '',
  partId = null,
  partName = null,
  first,
  last,
  note = null,
  source = 'manual',
  score = null,
  at = Date.now(),
}) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) {
    throw new Error('A section is a range of whole bars')
  }
  return {
    id,
    instrument,
    songFingerprint,
    songId,
    songTitle,
    partId,
    partName,
    first,
    last,
    name: sectionName({ first, last, partName, note }),
    note,
    source,
    // The take a spot came from counts as its first time through.
    scores: Number.isFinite(score) ? [{ at, score: round1(score) }] : [],
    timesPractised: Number.isFinite(score) ? 1 : 0,
    masteredAt: null,
    createdAt: at,
  }
}

/** The section after one more take of its passage, scored `score` (0–100). */
export function recordPractice(section, score, at = Date.now()) {
  if (!Number.isFinite(score)) return section
  const clamped = round1(Math.max(0, Math.min(100, score)))
  return {
    ...section,
    scores: [...section.scores, { at, score: clamped }].slice(-MAX_SCORES),
    timesPractised: section.timesPractised + 1,
  }
}

/**
 * What the library shows for a section: last and best score (null before
 * any), times practised, the trend (the latest TREND_POINTS scores), how
 * many takes were sung well, whether it can be marked mastered and whether
 * it is. `lastAt` is when it was last sung (or saved).
 */
export function sectionStats(section) {
  const scores = section.scores.map((s) => s.score)
  const well = scores.filter((s) => s >= MASTERY_SCORE).length
  const mastered = Boolean(section.masteredAt)
  return {
    last: scores.length ? scores.at(-1) : null,
    best: scores.length ? Math.max(...scores) : null,
    times: section.timesPractised,
    trend: scores.slice(-TREND_POINTS),
    well,
    mastered,
    canMaster: !mastered && well >= MASTERY_TAKES,
    lastAt: section.scores.at(-1)?.at ?? section.createdAt,
  }
}

/**
 * Library order: sections still being worked on first, worst last score
 * first (one never scored — saved by hand — leads, since it is the least
 * known), ties by the one sung longest ago; mastered sections after all of
 * them, most recently mastered first.
 */
export function sortSections(sections) {
  const keyed = sections.map((section) => ({ section, stats: sectionStats(section) }))
  keyed.sort((a, b) => {
    if (a.stats.mastered !== b.stats.mastered) return a.stats.mastered ? 1 : -1
    if (a.stats.mastered) return (b.section.masteredAt ?? 0) - (a.section.masteredAt ?? 0)
    const la = a.stats.last ?? -1
    const lb = b.stats.last ?? -1
    if (la !== lb) return la - lb
    return a.stats.lastAt - b.stats.lastAt
  })
  return keyed.map(({ section }) => section)
}

/** Mark (or unmark) a section mastered. */
export function setMastered(section, mastered, at = Date.now()) {
  return { ...section, masteredAt: mastered ? at : null }
}

/** The sections of one song's part, in score order (for the chips on the song screen). */
export function sectionsForSong(sections, { songFingerprint, partId = null, instrument = 'voice' }) {
  return sections
    .filter(
      (s) => s.songFingerprint === songFingerprint && (s.partId ?? null) === (partId ?? null) && (s.instrument ?? 'voice') === instrument,
    )
    .sort((a, b) => a.first - b.first || a.last - b.last)
}

/** The saved section for exactly this passage, if any. */
export function findSection(sections, passage) {
  return sections.find((s) => samePassage(s, passage)) ?? null
}

/**
 * A trouble spot's share of notes that landed, from a summarizeTake spot
 * ({ hit, total } over its bars), 0–100, or null without notes.
 */
export function spotScore(spot) {
  return spot?.total ? (spot.hit / spot.total) * 100 : null
}

/** Sections read back from storage: anything malformed is dropped rather than shown wrong. */
export function validSections(list) {
  if (!Array.isArray(list)) return []
  return list.filter(
    (s) =>
      s &&
      typeof s.id === 'string' &&
      typeof s.songFingerprint === 'string' &&
      Number.isInteger(s.first) &&
      Number.isInteger(s.last) &&
      s.first >= 0 &&
      s.first <= s.last &&
      typeof s.name === 'string' &&
      Array.isArray(s.scores) &&
      s.scores.every((x) => Number.isFinite(x?.score) && Number.isFinite(x?.at)) &&
      Number.isInteger(s.timesPractised),
  )
}
