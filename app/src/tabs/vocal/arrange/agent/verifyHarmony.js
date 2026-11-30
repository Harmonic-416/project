import { chordTones } from '../arrange.js'
import { SLOTS_PER_BEAT } from '../../../guitar/song/transcribe/scoreXml.js'
import { chordOf, keyPcs } from './harmonyInput.js'
import { assertMelody } from './verifyMelody.js'

/**
 * The harmony gate (agent-design.md §3): the proposed chords checked
 * against the verified melody, which they may not contradict, and the
 * candidates, which they may leave only with a reason the melody or the
 * progression shows. Returns { ok, failures: [{ code, message, bar?,
 * half? }] }. Pure.
 */

const OFF_CANDIDATE = 0.2
const BORROWED = 0.15
const NON_CHORD_STRONG = 0.25

export function verifyHarmony(input, proposal, melody) {
  assertMelody(melody)
  if (input.hash !== melody.hash) throw new Error('The harmony input was built for another melody.')
  const failures = []
  const fail = (code, message, at = {}) => failures.push({ code, message, ...at })
  const scale = input.scale ? new Set(input.scale) : null
  const where = (h) => `bar ${h.bar}${h.half ? ', second half' : ''}`

  // complete
  const entries = proposal.halfBars
  if (entries.length !== input.halfBars.length || input.halfBars.some((h, i) => entries[i]?.bar !== h.bar || entries[i]?.half !== h.half)) {
    fail('complete', `answer one entry per half-bar, in order: ${input.halfBars.length} entries with exactly the bar and half given`)
    return { ok: false, failures }
  }
  entries.forEach((e, i) => {
    if (!input.vocabulary.includes(e.chord)) fail('complete', `${where(input.halfBars[i])}: "${e.chord}" is not in the vocabulary`)
  })
  if (failures.length) return { ok: false, failures }

  // keyInScale
  const { tonic, minor } = proposal.key
  if (!Number.isInteger(tonic) || tonic < 0 || tonic > 11) fail('keyInScale', `the key's tonic must be 0-11, not ${tonic}`)
  else if (scale) {
    if (!keyPcs(tonic, minor).every((pc) => scale.has(pc))) fail('keyInScale', `the key has notes outside the song's scale; choose one of keyCandidates`)
  } else if (tonic !== input.fallbackKey.tonic || minor !== input.fallbackKey.minor) fail('keyInScale', 'with no scale heard, the key must be the one given in keyCandidates')

  const chords = entries.map((e) => chordOf(e.chord))
  let strongHalves = 0
  let nonChordStrong = 0
  let off = 0
  let borrowed = 0
  input.halfBars.forEach((h, i) => {
    const chord = chords[i]
    const entry = entries[i]
    const [s0, s1] = h.slots
    const over = melody.notes.filter((e) => e.start < s1 && e.end > s0)
    const strong = over.filter((e) => e.start <= s0 && e.end > s0)
    if (strong.length) strongHalves += 1
    if (!chord) {
      if (!h.candidates.some((c) => c.chord === null)) off += 1
      return
    }
    const tones = chordTones(chord)
    const pc = (e) => ((e.midi % 12) + 12) % 12
    const held = (e) => e.end - e.start >= SLOTS_PER_BEAT

    // melodyStrong
    for (const e of strong) {
      if (tones.includes(pc(e))) continue
      if (held(e)) fail('melodyStrong', `${where(h)}: the melody holds ${noteOf(pc(e))} from the first beat, which is not in ${chord.id}`, { bar: h.bar, half: h.half })
      else if (!entry.melodyTone) fail('melodyStrong', `${where(h)}: the melody's ${noteOf(pc(e))} on the first beat is not in ${chord.id}; set melodyTone or choose a chord that has it`, { bar: h.bar, half: h.half })
      else nonChordStrong += 1
    }

    // melodyNever: a held note against a semitone in the chord. A note that comes in after the half-bar's first beat and lasts no
    // more than a beat is a passing or neighbour tone (B–C over G, G over D): a choir sings those against the chord all the time.
    const sustained = (e) => held(e) && (strong.includes(e) || e.end - e.start > SLOTS_PER_BEAT)
    for (const e of over.filter(sustained)) {
      const p = pc(e)
      if (tones.includes(p)) continue
      const rub = tones.find((t) => (t - p + 12) % 12 === 1 || (p - t + 12) % 12 === 1)
      if (rub !== undefined) fail('melodyNever', `${where(h)}: ${chord.id} has ${noteOf(rub)}, a semitone from the melody's held ${noteOf(p)}`, { bar: h.bar, half: h.half })
    }

    // evidence
    if (!h.candidates.some((c) => c.chord === chord.id)) {
      off += 1
      const first = strong[0]
      const hasThird = chord.kind !== 'sus2' && chord.kind !== 'sus4'
      const byMelody = entry.evidence === 'melody' && first && (pc(first) === tones[0] || (hasThird && pc(first) === tones[1]))
      const resolves = (other) => other && (other.id === chord.id || (diatonic(other, scale) && [5, 7].includes((other.root - chord.root + 12) % 12)))
      const neighbours = [chords[i - 1], chords[i + 1]].filter((c, k) => (k === 0 ? i > 0 : i + 1 < chords.length))
      const byProgression = entry.evidence === 'progression' && neighbours.length > 0 && neighbours.every(resolves)
      if (!byMelody && !byProgression) fail('evidence', `${where(h)}: ${chord.id} is not a candidate, and the ${entry.evidence === 'melody' ? "melody's strong note is not its root or third" : entry.evidence === 'progression' ? "neighbouring chords don't lead to it" : 'band evidence names only the candidates'}`, { bar: h.bar, half: h.half })
    }

    // borrowed
    if (scale && !diatonic(chord, scale)) {
      borrowed += 1
      if (!String(entry.reason ?? '').trim()) fail('borrowed', `${where(h)}: ${chord.id} has a note outside the scale; give a reason`, { bar: h.bar, half: h.half })
    }
  })
  const n = input.halfBars.length
  if (off > OFF_CANDIDATE * n) fail('evidence', `${off} of the half-bars use a chord that is not a candidate; at most ${Math.floor(OFF_CANDIDATE * n)} (20%)`)
  if (nonChordStrong > NON_CHORD_STRONG * Math.max(strongHalves, 1)) fail('melodyStrong', `${nonChordStrong} strong melody notes are not in their chord; at most a quarter`)
  if (borrowed > BORROWED * n) fail('borrowed', `${borrowed} of the half-bars use a chord with notes outside the scale; at most ${Math.floor(BORROWED * n)} (15%)`)
  return { ok: failures.length === 0, failures }
}

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const noteOf = (pc) => NAMES[pc]
const diatonic = (chord, scale) => !scale || chordTones(chord).every((pc) => scale.has(pc))

/** The recording's chord track with the proposal's chord on every beat of each half-bar it names (the rest as `track` had them). */
export function toBeatTrack(input, proposal, track) {
  const out = track.slice()
  input.halfBars.forEach((h, i) => {
    const chord = chordOf(proposal.halfBars[i].chord)
    for (const b of h.beats) out[b] = chord
  })
  return out
}
