import { SLOTS_PER_BEAT } from '../../../guitar/song/transcribe/scoreXml.js'
import { TEMPLATES } from '../../../guitar/song/transcribe/chords.js'
import { estimateKey, keyOf, songEmission } from '../arrange.js'
import { measuresOf, position } from './draft.js'
import { noteName } from './report.js'
import { CHORD_IDS } from './schema.js'
import { assertMelody } from './verifyMelody.js'

/**
 * The harmony agent's input (agent-design.md §1b): per half-bar of the
 * arrangement, today's chord (`baseline`, songChords'), the top chords by
 * the same fit songChords uses (chordEmission with the scale bonus,
 * songEmission) heard with the *verified* tune, and that tune's notes,
 * read-only. Also the keys the song's scale allows, and the vocabulary.
 * The model only re-ranks; it can't name a chord outside the vocabulary.
 *
 * Bookkeeping fields the model doesn't see (prompts.js's harmonyView):
 * each half-bar's `beats` (indices into the recording's chord track) and
 * `slots`, the melody's `hash`, and `fallbackKey`. Pure.
 */

const TOP = 3
const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

/** A key's seven pitch classes (natural minor for a minor key). */
export const keyPcs = (tonic, minor) => (minor ? MINOR : MAJOR).map((i) => (tonic + i) % 12)

/** How much of each pitch class the verified tune sings on each beat of the recording (sungByBeat's form, from the grid). */
export function sungFromNotes(notes, origin, beats) {
  const out = new Array(beats)
  for (const e of notes) {
    const from = origin + e.start / SLOTS_PER_BEAT
    const to = origin + e.end / SLOTS_PER_BEAT
    for (let b = Math.max(0, Math.floor(from)); b < Math.min(beats, Math.ceil(to)); b += 1) {
      const within = Math.min(to, b + 1) - Math.max(from, b)
      if (within > 0) (out[b] ??= new Array(12).fill(0))[((e.midi % 12) + 12) % 12] += within
    }
  }
  return out
}

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]))
/** A chord name (a TEMPLATES id) as a beat chord ({ root, kind, id }), or null. */
export const chordOf = (id) => (id && BY_ID.has(id) ? { root: BY_ID.get(id).root, kind: BY_ID.get(id).kind, id } : null)

/**
 * HarmonyInput for the VerifiedMelody `melody` (asserted unchanged) and
 * draftMelody's `context`; null without the beats' pitch profiles (the
 * chords are then the recogniser's held by the half-bar, and there's
 * nothing to choose among).
 */
export function harmonyCandidates(context, melody) {
  assertMelody(melody)
  const { grid, profiles, scale, track, fromProfiles } = context
  if (!fromProfiles) return null
  const { beatsPerBar, origin } = grid
  const half = beatsPerBar % 2 === 0 ? beatsPerBar / 2 : beatsPerBar
  const perBar = beatsPerBar / half
  const measures = measuresOf(melody.notes, beatsPerBar)
  const emission = songEmission(profiles, scale, sungFromNotes(melody.notes, origin, track.length))

  const halfBars = []
  for (let bar = 1; bar <= measures; bar += 1) {
    for (let h = 0; h < perBar; h += 1) {
      const first = (bar - 1) * beatsPerBar + h * half // beats from bar 1
      const beats = Array.from({ length: half }, (_, k) => origin + first + k).filter((b) => b >= 0 && b < track.length)
      if (!beats.length) continue
      const baseline = track[beats[0]]?.id ?? null
      const fit = TEMPLATES.map((_, s) => beats.reduce((sum, b) => sum + emission[b][s], 0) / beats.length)
      const ranked = TEMPLATES.map((t, s) => ({ chord: t.id, fit: Math.round(fit[s] * 100) / 100 }))
        .sort((a, b) => b.fit - a.fit)
        .slice(0, TOP)
      if (!ranked.some((c) => c.chord === baseline)) ranked.push({ chord: baseline, fit: baseline ? Math.round(fit[TEMPLATES.findIndex((t) => t.id === baseline)] * 100) / 100 : null })
      const slots = [first * SLOTS_PER_BEAT, (first + half) * SLOTS_PER_BEAT]
      const notes = melody.notes
        .filter((e) => e.start < slots[1] && e.end > slots[0])
        .map((e) => ({
          beat: position(Math.max(e.start, slots[0]), beatsPerBar).beat,
          pc: ((e.midi % 12) + 12) % 12,
          name: noteName(e.midi).replace(/-?\d+$/, ''),
          held: e.end - e.start,
          syllable: e.lyric?.text ?? null,
          strong: e.start <= slots[0] && e.end > slots[0],
        }))
      halfBars.push({ bar, half: h, baseline, candidates: ranked, melody: notes, melodyPcs: [...new Set(notes.map((n) => n.pc))].sort((a, b) => a - b), beats, slots })
    }
  }

  const fallbackKey = estimateKey(melody.notes, beatsOf(track, origin, measures * beatsPerBar))
  const keyCandidates = scale
    ? Array.from({ length: 24 }, (_, i) => ({ tonic: i % 12, minor: i >= 12 }))
        .filter((k) => keyPcs(k.tonic, k.minor).every((pc) => scale.has(pc)))
        .map((k) => ({ name: keyOf(k.tonic, k.minor).name, tonic: k.tonic, minor: k.minor }))
    : [{ name: fallbackKey.name, tonic: fallbackKey.tonic, minor: fallbackKey.minor }]
  return {
    grid: { beatsPerBar, measures, halfBars: halfBars.length },
    scale: scale ? [...scale].sort((a, b) => a - b) : null,
    keyCandidates,
    halfBars,
    vocabulary: [...CHORD_IDS, null],
    hash: melody.hash,
    fallbackKey: { tonic: fallbackKey.tonic, minor: fallbackKey.minor },
  }
}

const beatsOf = (track, origin, count) => Array.from({ length: count }, (_, b) => track[origin + b] ?? null)
