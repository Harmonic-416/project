import { SLOTS_PER_BEAT } from '../../../guitar/song/transcribe/scoreXml.js'
import { chordTones } from '../arrange.js'

/**
 * A report on the written parts (agent-design.md §1c): counts of what a
 * choral arranger would flag. Not a gate: the parts are already the best
 * the voicing search found, and there'd be nothing better to fall back to.
 *   outOfRange              notes outside their part's range
 *   crossings               moments two neighbouring parts cross (the
 *                           soloist of a solo voicing excepted)
 *   parallels               fifths or octaves moved in parallel between
 *                           two parts from one moment to the next
 *   incompleteStrongBeats   bar and half-bar beats where three or more parts
 *                           sing without the chord's root or third
 * `result` is writeParts', `voices` its ensemble's, `beatChords` the chord on
 * each beat of the arrangement (composeParts'). Pure.
 */
export function checkParts(result, { voices, beatChords, solo = false }) {
  const { parts, melodyPart, beatsPerBar } = result
  const counts = { outOfRange: 0, crossings: 0, parallels: 0, incompleteStrongBeats: 0 }
  parts.forEach((part, v) => {
    for (const e of part.events) if (e.midi < voices[v].low || e.midi > voices[v].high) counts.outOfRange += 1
  })
  const sounding = (slot) => parts.map((p) => p.events.find((e) => e.start <= slot && e.end > slot)?.midi ?? null)
  const moments = [...new Set(parts.flatMap((p) => p.events.map((e) => e.start)))].sort((a, b) => a - b)
  let before = null
  for (const slot of moments) {
    const now = sounding(slot)
    const order = now.map((p, v) => ({ p, v })).filter(({ p, v }) => p !== null && !(solo && v === melodyPart))
    for (let k = 1; k < order.length; k += 1) if (order[k].p >= order[k - 1].p) counts.crossings += 1
    if (before) {
      for (let a = 0; a < now.length; a += 1) {
        for (let b = a + 1; b < now.length; b += 1) {
          if ([before[a], before[b], now[a], now[b]].includes(null)) continue
          if (before[a] === now[a] && before[b] === now[b]) continue
          const was = (((before[a] - before[b]) % 12) + 12) % 12
          const is = (((now[a] - now[b]) % 12) + 12) % 12
          const same = (now[a] - before[a]) * (now[b] - before[b]) > 0
          if (same && was === is && (is === 0 || is === 7)) counts.parallels += 1
        }
      }
    }
    before = now
  }
  const half = (beatsPerBar % 2 === 0 ? beatsPerBar / 2 : beatsPerBar) * SLOTS_PER_BEAT
  for (let slot = 0; slot < beatChords.length * SLOTS_PER_BEAT; slot += half) {
    const chord = beatChords[slot / SLOTS_PER_BEAT]
    const now = sounding(slot).filter((p) => p !== null)
    if (!chord || now.length < 3) continue
    const [root, third] = chordTones(chord)
    const pcs = now.map((p) => p % 12)
    const hasThird = chord.kind !== 'sus2' && chord.kind !== 'sus4'
    if (!pcs.includes(root) || (hasThird && !pcs.includes(third))) counts.incompleteStrongBeats += 1
  }
  return counts
}
