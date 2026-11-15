import { chordParts, intervalClass, lastBefore, soundingAt } from './uppers.js'

/**
 * The bass line, written first (Sharon's ten steps: the solo, then the
 * bass, then the uppers): a Viterbi pass over (rhythm slot, pitch) — the
 * slots from the texture's bass cells, the pitches MIDI 38–60 within the
 * bass part's range — that puts roots on the downbeats, roots and fifths
 * on the weak slots, steps into the next chord, keeps leaps small and
 * stays out of octaves with the tune.
 *
 *   slot: { start, end (sixteenths), syllable }
 *   tune: the solo's events ({ start, end, midi }), sorted
 *
 * Costs (BASS_COSTS) are the research brief's starting weights
 * (docs/arranger-research.md, Strategy B), plus parallel fifths and
 * octaves with the tune at the uppers' scale, since a bass moving with the
 * tune into an octave is what a listener hears as a mistake.
 *
 * Pure; unit-tested in app/tests/arrangeTexture.test.js.
 */

export const BASS_LOW = 38
export const BASS_HIGH = 60

export const BASS_COSTS = {
  downbeatNonRoot: 8, // a chord tone other than the root on a bar's downbeat
  changeNonRoot: 5, // … on a chord change inside the bar
  steppedInversion: 2, // what either costs instead when the bass gets there by step
  strongNonChord: 20, // a note outside the chord on a strong slot
  weakOtherTone: 2, // the third or seventh on a weak slot (root and fifth are free)
  weakNonChord: 6, // a note outside the chord on a weak slot …
  approach: -2, // … or any note, stepping into the next chord's root (the non-chord cost refunded but for `passing`)
  passing: 3, // what a non-chord approach note still costs: a chord tone stepping in is better
  leapOverFifth: 3,
  leapOverOctave: 10,
  octavesWithTune: 6, // the tune's pitch class on a beat
  divorced: 8, // more than an octave below the next part up
  harshWithTune: 4, // a semitone (or major seventh) against the tune, per slot it lasts
  parallelFifth: 60, // moving with the tune into the same fifth …
  parallelOctave: 100, // … or octave
  register: 0.05, // per semitone from the middle of the range
  crowd: 1.5, // per semitone the bass sits too close under the tune to leave the other parts room …
  crowdMax: 6, // … at most (less than a downbeat off the root)
  high: 0.5, // per semitone above the `ceiling` that leaves the part above room for a chord
  motion: 0.1, // per semitone moved
}

/**
 * What a bass pitch `p` costs on `slot` alone. `context`: { chordAt,
 * perBar, tune, nextLow (the lowest pitch the part above sings, or
 * null), centre }.
 */
export function bassEmission(slot, p, { chordAt, perBar, tune = [], nextLow = null, ceiling = null, centre = 49, room = 10, tuneRegister = null, fifthCost = 0, costs = BASS_COSTS }) {
  const chord = chordAt(slot.start)
  const { tones, root, fifth } = chordParts(chord)
  const pc = ((p % 12) + 12) % 12
  const before = slot.start > 0 ? chordAt(slot.start - 1) : null
  const bar = slot.start % perBar === 0
  const change = !bar && before?.id !== chord.id
  let cost = costs.register * Math.abs(p - centre)
  if (bar || change) {
    if (pc !== root) cost += tones.includes(pc) ? (bar ? costs.downbeatNonRoot : costs.changeNonRoot) : costs.strongNonChord
  } else if (pc === fifth && fifthCost) {
    cost += fifthCost
  } else if (pc !== root && pc !== fifth) {
    // A passing or approach note a semitone from a chord tone rubs against whoever sings it: as good as ruled out.
    const rubs = tones.some((t) => intervalClass(pc, t) === 1 || intervalClass(pc, t) === 11)
    cost += tones.includes(pc) ? costs.weakOtherTone : rubs ? costs.strongNonChord : costs.weakNonChord
  }
  // Against the tune: octaves on a beat, and semitone rubs for as long as they last.
  const onBeat = slot.start % 4 === 0
  const sung = soundingAt(tune, slot.start)
  if (onBeat && sung !== null && pc !== root && ((sung % 12) + 12) % 12 === pc) cost += costs.octavesWithTune
  // Room for the parts between the tune (where it sits in the bar) and the bass.
  const register = tuneRegister ? tuneRegister(slot.start) : sung
  if (register !== null && p > register - room) cost += Math.min(costs.crowdMax, costs.crowd * (p - (register - room)))
  for (const n of tune) {
    if (n.end <= slot.start || n.start >= slot.end) continue
    const ic = intervalClass(n.midi, p)
    if (ic === 1 || ic === 11) cost += (costs.harshWithTune * (Math.min(n.end, slot.end) - Math.max(n.start, slot.start))) / Math.max(1, slot.end - slot.start)
  }
  if (nextLow !== null && p < nextLow - 12) cost += costs.divorced
  // High enough to crowd the parts above it.
  if (ceiling !== null && p > ceiling) cost += costs.high * (p - ceiling)
  return cost
}

/**
 * Moving the bass from `p0` on slot `a` to `p` on slot `b`: leaps,
 * inversions reached by step, approach notes into the next chord's root,
 * and parallel fifths and octaves with the tune.
 */
export function bassTransition(a, p0, b, p, { chordAt, perBar, tune = [], costs = BASS_COSTS, leadMove = null }) {
  const leap = Math.abs(p - p0)
  let cost = costs.motion * leap
  if (leap > 7) cost += costs.leapOverFifth
  if (leap > 12) cost += costs.leapOverOctave
  const from = chordAt(a.start)
  const to = chordAt(b.start)
  const next = chordParts(to)
  const pc = ((p % 12) + 12) % 12
  const pc0 = ((p0 % 12) + 12) % 12
  const bar = b.start % perBar === 0
  const changes = from.id !== to.id
  // A first inversion on a strong slot, reached by step.
  if ((bar || changes) && pc === next.third && leap > 0 && leap <= 2) {
    cost -= (bar ? costs.downbeatNonRoot : costs.changeNonRoot) - costs.steppedInversion
  }
  // Stepping into the next chord's root: the approach note (a non-chord one is forgiven).
  if (changes && pc === next.root && leap > 0 && leap <= 2) {
    cost += costs.approach
    const wasOutside = !chordParts(from).tones.includes(pc0)
    const wasStrong = a.start % perBar === 0 || (a.start > 0 && chordAt(a.start - 1)?.id !== from.id)
    if (wasOutside && !wasStrong && a.end - a.start <= 4 && a.start % 4 !== 0) cost -= costs.weakNonChord - costs.passing
  }
  // Parallel fifths and octaves with the tune, where both move at once (after a rest of a beat or more, nobody hears them).
  if (b.start - a.end < 4) {
    const [l0, l1] = leadMove ?? tuneMove(tune, b.start, a.start)
    if (l0 !== null && l1 !== null && l0 !== l1 && p0 !== p && Math.sign(l1 - l0) === Math.sign(p - p0)) {
      const i0 = intervalClass(l0, p0)
      const i1 = intervalClass(l1, p)
      if (i0 === i1 && i1 === 0) cost += costs.parallelOctave
      if (i0 === i1 && i1 === 7) cost += costs.parallelFifth
    }
  }
  return cost
}

/** The tune's pitch before `slot` (its last note, if still sounding after `since`) and the one it moves to there: [before, after], nulls where it doesn't move. */
export function tuneMove(tune, slot, since = slot - 1) {
  const l1 = tune.find((n) => n.start === slot)?.midi ?? null
  const l0 = l1 === null ? null : lastBefore(tune, slot, since)
  return [l0, l1]
}

/**
 * The bass's pitches for `slots` (in order, each with a chord): one event
 * per slot, { start, end, midi, lyric }. `options`: { chordAt, perBar,
 * tune, low, high (the part's range; clamped to 38–60), nextLow, ceiling
 * (the highest the bass sits without crowding the part above), room
 * (semitones to leave under the tune for the parts between), lowest (leave
 * that room under the tune's lowest note in the bar, not its median), fifthCost
 * (what the fifth costs on a weak slot: alone under the tune, a bass on
 * the fifth turns the chord into another) }.
 */
export function bassLine(slots, { chordAt, perBar, tune = [], low = BASS_LOW, high = BASS_HIGH, nextLow = null, ceiling = null, room = 10, lowest = false, fifthCost = 0, costs = BASS_COSTS }) {
  if (!slots.length) return []
  const lo = Math.max(BASS_LOW, low)
  const hi = Math.max(lo, Math.min(BASS_HIGH, high))
  const pitches = []
  for (let p = lo; p <= hi; p += 1) pitches.push(p)
  const centre = (lo + hi) / 2 - 1
  // The tune's register in each bar: the median of what it sings there (`lowest`: its lowest note, when every part must stay under it).
  const medians = new Map()
  const tuneRegister = (slot) => {
    const bar = Math.floor(slot / perBar)
    if (!medians.has(bar)) {
      const sung = tune.filter((n) => n.end > bar * perBar && n.start < (bar + 1) * perBar).map((n) => n.midi).sort((x, y) => x - y)
      medians.set(bar, sung.length ? sung[lowest ? 0 : Math.floor(sung.length / 2)] : null)
    }
    return medians.get(bar)
  }
  const context = { chordAt, perBar, tune, nextLow, ceiling, centre, room, tuneRegister, fifthCost, costs }
  let totals = pitches.map((p) => bassEmission(slots[0], p, context))
  const back = [pitches.map(() => -1)]
  for (let s = 1; s < slots.length; s += 1) {
    const next = []
    const from = []
    const step = { ...context, leadMove: tuneMove(tune, slots[s].start, slots[s - 1].start) }
    pitches.forEach((p) => {
      const own = bassEmission(slots[s], p, context)
      let best = Infinity
      let arg = -1
      pitches.forEach((p0, k) => {
        const total = totals[k] + bassTransition(slots[s - 1], p0, slots[s], p, step)
        if (total < best) {
          best = total
          arg = k
        }
      })
      next.push(best + own)
      from.push(arg)
    })
    totals = next
    back.push(from)
  }
  let k = totals.reduce((best, t, i) => (t < totals[best] ? i : best), 0)
  const chosen = new Array(slots.length)
  for (let s = slots.length - 1; s >= 0; s -= 1) {
    chosen[s] = pitches[k]
    k = back[s][k]
  }
  return slots.map((slot, s) => ({ start: slot.start, end: slot.end, midi: chosen[s], ...(slot.syllable ? { lyric: { text: slot.syllable, syllabic: 'single' } } : {}) }))
}
