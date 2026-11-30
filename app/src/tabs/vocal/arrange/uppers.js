import { KINDS } from '../../guitar/practice/chordNames.js'

/**
 * The upper backing parts' voicings, chosen after the bass: one voicing per
 * span (a stretch of one chord, at most a bar, or a homophony segment) by
 * a Viterbi pass, every pattern note of a part in the span singing that
 * part's pitch. It extends arrange.js's voiceSegments with the costs an
 * arranger (and ekzhang/harmony's DP) uses: crossing, parallel fifths and
 * octaves against every other part — the uppers, the bass (fixed) and the
 * tune — spacing, mud low down, staying under the lead, a complete chord,
 * held common tones and small moves.
 *
 *   span: { start, end (sixteenths), chord, notes: [[{ start, end }] per upper part] }
 *
 * Pure; unit-tested in app/tests/arrangeTexture.test.js.
 */

const KIND = Object.fromEntries(KINDS.map((k) => [k.quality, k]))

/** A chord's pitch classes by function: { tones, root, third, fifth, seventh } (null where it has none). */
export function chordParts(chord) {
  const intervals = KIND[chord.kind]?.intervals ?? [0, 4, 7]
  const at = (...wanted) => {
    const i = intervals.find((x) => wanted.includes(x))
    return i === undefined ? null : (chord.root + i) % 12
  }
  return {
    tones: intervals.map((i) => (chord.root + i) % 12),
    root: chord.root % 12,
    third: at(3, 4),
    fifth: at(7, 6, 8),
    seventh: at(10, 11, 9),
  }
}

/** The interval class from `b` up to `a`, 0–11. */
export const intervalClass = (a, b) => (((a - b) % 12) + 12) % 12

/**
 * The pitch `events` (sorted) last sang before sixteenth `slot`, if that
 * note was still sounding after `since`: what an ear (and a score's
 * vertical slices) takes as the line's previous note across a short rest.
 */
export function lastBefore(events, slot, since) {
  let found = null
  for (const e of events) {
    if (e.start >= slot) break
    found = e
  }
  return found && found.end > since ? found.midi : null
}

/** The pitch `events` (sorted, not overlapping) sound at sixteenth `slot`, or null. */
export function soundingAt(events, slot) {
  let lo = 0
  let hi = events.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const e = events[mid]
    if (e.end <= slot) lo = mid + 1
    else if (e.start > slot) hi = mid - 1
    else return e.midi
  }
  return null
}

export const UPPER_COSTS = {
  crossing: 40, // a part at or past its neighbour (the bass included)
  parallelFifth: 60,
  parallelOctave: 100, // and unisons
  spread: 15, // adjacent upper parts more than an octave apart
  divorced: 8, // the lowest upper part more than an octave above the bass …
  farDivorced: 15, // … and more again past a twelfth
  mud: 10, // adjacent parts closer than a minor third below MIDI 52
  atLead: 20, // a backing part at or above the soloist (share of the span)
  unisonLead: 8, // … on the soloist's very note
  pastTune: 40, // a choir part on the wrong side of the tune (non-solo voicings)
  missingThird: 25,
  missingRoot: 10,
  uppersWithoutRoot: 3, // three or more upper parts not making a whole chord by themselves
  missingFifth: 3,
  missingSeventh: 6,
  doubledThird: 8,
  doubledSeventh: 20,
  harshWithTune: 6, // a semitone rub with the tune (share of the span)
  heldTone: -2, // a part keeping its pitch
  noRock: 2, // an ostinato part with no neighbouring chord tone to rock to
  register: 0.04, // per semitone from the middle of the part's range
  edge: 0.4, // per semitone within 2 of the range's edge
  step: 0.3, // per semitone moved
  leap: 1, // per semitone past a third
  bigLeap: 5, // past a fifth
}

/**
 * What a span needs to know of the fixed parts: the tune's notes (clipped)
 * and its pitch before and at the start, the bass's likewise, the chord's
 * functions.
 */
export function spanContext(span, { tune = [], bass = [] }) {
  const clip = (events) =>
    events.filter((e) => e.start < span.end && e.end > span.start).map((e) => ({ midi: e.midi, dur: Math.min(e.end, span.end) - Math.max(e.start, span.start) }))
  const bassOver = clip(bass)
  const span_ = Math.max(1, span.end - span.start)
  const root = span.chord.root % 12
  return {
    bassRootShare: bassOver.filter((e) => e.midi % 12 === root).reduce((s, e) => s + e.dur, 0) / span_,
    length: Math.max(1, span.end - span.start),
    tuneOver: clip(tune),
    tuneBefore: lastBefore(tune, span.start, span.start - 8),
    tuneAt: soundingAt(tune, span.start),
    bassBefore: lastBefore(bass, span.start, span.start - 8),
    bassAt: soundingAt(bass, span.start),
    bassMax: bassOver.length ? Math.max(...bassOver.map((e) => e.midi)) : null,
    bassMin: bassOver.length ? Math.min(...bassOver.map((e) => e.midi)) : null,
    parts: chordParts(span.chord),
    tuneLow: span.end > span.start ? Math.min(Infinity, ...clip(tune).map((e) => e.midi)) : Infinity,
    rock: span.notes ? span.notes.map((list) => list.some((n) => n.flag === 'alt')) : [],
  }
}

/**
 * The cost of one voicing (`pitches`, upper parts top first) on its own.
 * `voices`: the upper parts' { low, high }; `solo`: the tune is a soloist
 * the backing stays under; else `above` upper parts sit over the tune and
 * the rest under it.
 */
export function voicingCost(pitches, ctx, voices, { solo = true, above = 0, costs = UPPER_COSTS } = {}) {
  let cost = 0
  const n = pitches.length
  for (let k = 0; k < n; k += 1) {
    const p = pitches[k]
    const { low, high } = voices[k]
    cost += costs.register * Math.abs(p - (low + high) / 2) + costs.edge * Math.max(0, low + 2 - p, p - (high - 2))
    if (k + 1 < n) {
      const gap = p - pitches[k + 1]
      if (gap <= 0) cost += costs.crossing
      if (gap > 12) cost += costs.spread
      if (gap < 3 && pitches[k + 1] < 52) cost += costs.mud
    }
    for (const t of ctx.tuneOver) {
      const share = t.dur / ctx.length
      if (solo) {
        if (p >= t.midi) cost += costs.atLead * share
        if (p === t.midi) cost += costs.unisonLead * share
      } else if (k < above ? p <= t.midi : p >= t.midi) cost += costs.pastTune * share
      const ic = intervalClass(p, t.midi)
      if (ic === 1 || ic === 11) cost += costs.harshWithTune * share
    }
  }
  // An ostinato that rocks wants a chord tone next to its pitch, clear of its neighbours.
  for (let k = 0; k < n; k += 1) {
    if (!ctx.rock?.[k]) continue
    const p = pitches[k]
    const floor = k + 1 < n ? pitches[k + 1] : (ctx.bassMax ?? -Infinity)
    const ceiling = Math.min(k > 0 ? pitches[k - 1] : Infinity, solo || k >= above ? ctx.tuneLow : Infinity, voices[k].high + 1)
    let room = false
    for (let d = 1; d <= 5 && !room; d += 1) {
      if (ctx.parts.tones.includes((p - d) % 12) && p - d > floor && p - d >= voices[k].low) room = true
      if (ctx.parts.tones.includes((p + d) % 12) && p + d < ceiling) room = true
    }
    if (!room) cost += costs.noRock
  }
  // The lowest upper part over the bass.
  const lowest = pitches[n - 1]
  if (ctx.bassMax !== null && n) {
    if (lowest <= ctx.bassMax) cost += costs.crossing
    if (lowest - ctx.bassMin > 12) cost += costs.divorced
    if (lowest - ctx.bassMin > 19) cost += costs.farDivorced
    if (lowest - ctx.bassMax < 3 && ctx.bassMax < 52) cost += costs.mud
  }
  // The chord complete: the uppers, the bass's note and the tune's.
  const { root, third, fifth, seventh } = ctx.parts
  const pcs = pitches.map((p) => p % 12)
  const heard = [...pcs, ...(ctx.bassAt !== null ? [ctx.bassAt % 12] : []), ...(ctx.tuneAt !== null ? [ctx.tuneAt % 12] : [])]
  const backing = [...pcs, ...(ctx.bassAt !== null ? [ctx.bassAt % 12] : [])]
  const count = (list, pc) => list.filter((x) => x === pc).length
  // The root: in the uppers or the tune, unless the bass holds it through most of the span (it moves to the fifth and back).
  const rootHeld = (ctx.bassRootShare ?? 1) >= 0.75
  if (!count(pcs, root) && !(ctx.tuneAt !== null && ctx.tuneAt % 12 === root) && !rootHeld) cost += costs.missingRoot
  if (n >= 3 && !count(pcs, root)) cost += costs.uppersWithoutRoot
  if (third !== null && !count(heard, third)) cost += costs.missingThird
  if (fifth !== null && !count(heard, fifth)) cost += costs.missingFifth
  if (seventh !== null && !count(heard, seventh)) cost += costs.missingSeventh
  if (third !== null && count(backing, third) > 1) cost += costs.doubledThird
  if (seventh !== null && count(backing, seventh) > 1) cost += costs.doubledSeventh
  return cost
}

/** Parallel fifths and octaves (unisons) between pairs moving the same way: [[before, after] per part]. */
export function parallelCost(moves, costs = UPPER_COSTS) {
  let cost = 0
  for (let a = 0; a < moves.length; a += 1) {
    for (let b = a + 1; b < moves.length; b += 1) {
      const [a0, a1] = moves[a]
      const [b0, b1] = moves[b]
      if (a0 === null || a1 === null || b0 === null || b1 === null) continue
      const ma = a1 - a0
      const mb = b1 - b0
      if (!ma || !mb || Math.sign(ma) !== Math.sign(mb)) continue
      const i0 = intervalClass(a0, b0)
      const i1 = intervalClass(a1, b1)
      if (i0 !== i1) continue
      if (i1 === 0) cost += costs.parallelOctave
      else if (i1 === 7) cost += costs.parallelFifth
    }
  }
  return cost
}

/** Moving from voicing `before` to `after` at a span's start: each part's move, held tones, and parallels with each other, the bass and the tune. */
export function motionCost(before, after, ctx, costs = UPPER_COSTS) {
  let cost = 0
  for (let k = 0; k < after.length; k += 1) {
    const m = Math.abs(after[k] - before[k])
    if (m === 0) cost += costs.heldTone
    else cost += costs.step * m + costs.leap * Math.max(0, m - 4) + (m > 7 ? costs.bigLeap : 0)
  }
  const moves = after.map((p, k) => [before[k], p])
  moves.push([ctx.bassBefore, ctx.bassAt], [ctx.tuneBefore, ctx.tuneAt])
  return cost + parallelCost(moves, costs)
}

const KEEP = 60 // candidate voicings per span, cheapest first

/** The candidate voicings of a span: chord tones in each part's range, top part highest, as [{ pitches, cost }]. */
export function upperCandidates(span, ctx, voices, options = {}) {
  const tones = ctx.parts.tones
  const choices = voices.map(({ low, high }) => {
    const out = []
    for (let p = low; p <= high; p += 1) if (tones.includes(p % 12)) out.push(p)
    return out
  })
  const results = []
  const pitches = []
  const walk = (k) => {
    if (k === voices.length) {
      results.push({ pitches: pitches.slice(), cost: voicingCost(pitches, ctx, voices, options) })
      return
    }
    for (const p of choices[k]) {
      if (k > 0 && p >= pitches[k - 1]) continue
      pitches[k] = p
      walk(k + 1)
    }
    pitches.length = k
  }
  walk(0)
  return results.sort((a, b) => a.cost - b.cost).slice(0, KEEP)
}

/**
 * The upper parts' pitches for `spans` (in order): one array per span (top
 * first), or null for a span without a chord. `fixed`: { tune, bass }
 * events; `voices`: the upper parts' ranges; options as voicingCost's.
 */
export function voiceUppers(spans, voices, fixed, options = {}) {
  const out = spans.map(() => null)
  if (!voices.length) return spans.map((s) => (s.chord ? [] : null))
  const costs = options.costs ?? UPPER_COSTS
  let i = 0
  while (i < spans.length) {
    if (!spans[i].chord) {
      i += 1
      continue
    }
    let j = i
    while (j < spans.length && spans[j].chord && (j === i || spans[j].start === spans[j - 1].end)) j += 1
    const layers = []
    for (let s = i; s < j; s += 1) {
      const ctx = spanContext(spans[s], fixed)
      const options_ = upperCandidates(spans[s], ctx, voices, options)
      if (s === i) layers.push(options_.map((o) => ({ ...o, total: o.cost, from: -1 })))
      else {
        const previous = layers.at(-1)
        layers.push(
          options_.map((o) => {
            let best = { total: Infinity, from: -1 }
            previous.forEach((prev, k) => {
              const total = prev.total + o.cost + motionCost(prev.pitches, o.pitches, ctx, costs)
              if (total < best.total) best = { total, from: k }
            })
            return { ...o, ...best }
          }),
        )
      }
    }
    let k = layers.at(-1).reduce((best, o, n, all) => (o.total < all[best].total ? n : best), 0)
    for (let s = j - 1; s >= i; s -= 1) {
      const chosen = layers[s - i][k]
      out[s] = chosen.pitches
      k = chosen.from
    }
    i = j
  }
  return out
}
