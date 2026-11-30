import { beforeAll, describe, expect, it } from 'vitest'
import { draftMelody } from '../src/tabs/vocal/arrange/agent/draft.js'
import { harmonyCandidates } from '../src/tabs/vocal/arrange/agent/harmonyInput.js'
import { scriptedModel } from '../src/tabs/vocal/arrange/agent/mockModel.js'
import { LIMITS, checkHarmony, checkMelody } from '../src/tabs/vocal/arrange/agent/orchestrate.js'
import { renderHarmonyPrompt } from '../src/tabs/vocal/arrange/agent/prompts.js'
import { HARMONY_PROPOSAL_SCHEMA, validate } from '../src/tabs/vocal/arrange/agent/schema.js'
import { toBeatTrack, verifyHarmony } from '../src/tabs/vocal/arrange/agent/verifyHarmony.js'
import { melodyHash } from '../src/tabs/vocal/arrange/agent/verifyMelody.js'
import { twinkle } from './agentFixtures.js'

// Twinkle with the band's profiles: the tune C C G G | A A G – | F F E E | D D C –, in bars 2–5, over C C | F C | F C | G C.
let context
let melody
beforeAll(async () => {
  const prepared = draftMelody(twinkle({ profiles: true }))
  context = prepared.context
  melody = await checkMelody(prepared.draft, context, scriptedModel({ melody: [{ edits: [], unsure: [], summary: '' }] }).melody, { callMs: LIMITS.callMs, stageMs: LIMITS.melodyMs })
})

const at = (input, bar, half) => input.halfBars.findIndex((h) => h.bar === bar && h.half === half)
/** The baseline as a proposal, with `changes` ({ index: { chord, evidence, melodyTone } }) and `key`. */
function proposal(input, changes = {}, key = { name: 'C major', tonic: 0, minor: false, reason: 'ends on C' }) {
  return {
    key,
    halfBars: input.halfBars.map((h, i) => ({ bar: h.bar, half: h.half, chord: h.baseline, evidence: 'band', reason: 'heard', confidence: 0.9, melodyTone: null, ...changes[i] })),
    unsure: [],
    summary: '',
  }
}
const codes = (verdict) => verdict.failures.map((f) => f.code)
/** A melody with its own fingerprint (as the gate would hand it on). */
const melodyOf = (notes) => ({ notes, hash: melodyHash(notes) })

describe('the harmony input', () => {
  it('has a half-bar for every half of every bar, today’s chord and the top candidates, and the fixed tune', () => {
    const input = harmonyCandidates(context, melody)
    expect(input.halfBars).toHaveLength(12)
    expect(input.halfBars.map((h) => h.baseline).slice(2, 10)).toEqual(['C', 'C', 'F', 'C', 'F', 'C', 'G', 'C'])
    for (const h of input.halfBars) {
      expect(h.candidates.length).toBeGreaterThanOrEqual(3)
      expect(h.candidates.map((c) => c.chord)).toContain(h.baseline)
    }
    const d = input.halfBars[at(input, 5, 0)]
    expect(d.melody[0]).toMatchObject({ beat: 1, pc: 2, name: 'D', held: 4, strong: true })
    expect(input.keyCandidates.map((k) => k.name).sort()).toEqual(['A minor', 'C major'])
    expect(validate(HARMONY_PROPOSAL_SCHEMA, proposal(input))).toEqual([])
    expect(verifyHarmony(input, proposal(input), melody).ok).toBe(true)
    // The model sees no bookkeeping, and no song name.
    const prompt = renderHarmonyPrompt(input)
    expect(prompt).not.toMatch(/hash|fallbackKey|"slots"|Twinkle/)
  })

  it('refuses to work on a melody changed after the gate', () => {
    const changed = { ...melody, notes: melody.notes.map((n, i) => (i === 3 ? { ...n, midi: n.midi + 1 } : n)) }
    expect(() => harmonyCandidates(context, changed)).toThrow(/changed after the gate/)
    const input = harmonyCandidates(context, melody)
    expect(() => verifyHarmony(input, proposal(input), changed)).toThrow()
  })
})

describe('the harmony gate', () => {
  it('golden: a chord that clashes with a held melody note is refused, then the right one verified', async () => {
    const input = harmonyCandidates(context, melody)
    const d = at(input, 5, 0) // the melody holds D a whole beat on the downbeat
    input.halfBars[d].candidates = [{ chord: 'F', fit: 0.91 }, { chord: 'Dm', fit: 0.8 }]
    input.halfBars[d].baseline = 'F'
    const clash = proposal(input, { [d]: { chord: 'F' } })
    expect(codes(verifyHarmony(input, clash, melody))).toContain('melodyStrong')
    const right = proposal(input, { [d]: { chord: 'Dm', evidence: 'melody' } })
    expect(verifyHarmony(input, right, melody)).toEqual({ ok: true, failures: [] })
    const track = toBeatTrack(input, right, context.track)
    for (const b of input.halfBars[d].beats) expect(track[b].id).toBe('Dm')
    expect(track[input.halfBars[d].beats[0] - 1]).toEqual(context.track[input.halfBars[d].beats[0] - 1])
  })

  it('lets a chord rub against the melody only where the melody note is in it', () => {
    const input = harmonyCandidates(context, melody)
    const e = at(input, 4, 1) // the melody holds E a whole beat on the downbeat
    input.halfBars[e].candidates.push({ chord: 'Fmaj7', fit: 0.6 }, { chord: 'F', fit: 0.5 })
    expect(verifyHarmony(input, proposal(input, { [e]: { chord: 'Fmaj7' } }), melody).ok).toBe(true)
    expect(codes(verifyHarmony(input, proposal(input, { [e]: { chord: 'F' } }), melody))).toEqual(expect.arrayContaining(['melodyStrong', 'melodyNever']))

    // A C# from the second beat, held two beats, under Dm: D is a semitone from it.
    const n9 = melody.notes.find((n) => n.id === 'n9')
    const sharp = melodyOf(melody.notes.filter((n) => n !== n9).map((n) => (n.id === 'n8' ? { ...n, midi: 61, end: n9.end } : n)))
    const withSharp = harmonyCandidates(context, sharp)
    const f = at(withSharp, 4, 0)
    withSharp.halfBars[f].candidates.push({ chord: 'Dm', fit: 0.6 })
    const verdict = verifyHarmony(withSharp, proposal(withSharp, { [f]: { chord: 'Dm' } }), sharp)
    expect(verdict.failures.filter((x) => x.code === 'melodyNever' && x.half === 0)).toEqual([expect.objectContaining({ bar: 4, message: expect.stringMatching(/Dm has D, a semitone from the melody's held C#/) })])

    // The same C# for one beat after the first is a passing note: a choir sings it against Dm.
    const passing = melodyOf(melody.notes.map((n) => (n.id === 'n8' ? { ...n, midi: 61 } : n)))
    const withPassing = harmonyCandidates(context, passing)
    withPassing.halfBars[f].candidates.push({ chord: 'Dm', fit: 0.6 })
    expect(verifyHarmony(withPassing, proposal(withPassing, { [f]: { chord: 'Dm' } }), passing).failures).toEqual([])
  })

  it('takes a key made of the song’s scale only', () => {
    const input = harmonyCandidates(context, melody)
    expect(codes(verifyHarmony(input, proposal(input, {}, { name: 'E major', tonic: 4, minor: false, reason: '' }), melody))).toEqual(['keyInScale'])
    expect(verifyHarmony(input, proposal(input, {}, { name: 'A minor', tonic: 9, minor: true, reason: 'relative minor' }), melody).ok).toBe(true)
  })

  it('leaves the candidates only for a reason the melody or the progression shows, and seldom', () => {
    const input = harmonyCandidates(context, melody)
    const g = at(input, 2, 1) // the melody holds G, between C and F
    input.halfBars[g].candidates = [{ chord: 'Em', fit: 0.7 }, { chord: 'G', fit: 0.6 }]
    expect(codes(verifyHarmony(input, proposal(input, { [g]: { chord: 'C' } }), melody))).toEqual(['evidence'])
    expect(verifyHarmony(input, proposal(input, { [g]: { chord: 'C', evidence: 'progression' } }), melody).ok).toBe(true)
    expect(verifyHarmony(input, proposal(input, { [g]: { chord: 'C', evidence: 'melody' } }), melody).ok).toBe(false) // G is C's fifth, not its root or third

    const everywhere = harmonyCandidates(context, melody)
    for (const h of everywhere.halfBars) h.candidates = [{ chord: 'Bb', fit: 0.4 }]
    const verdict = verifyHarmony(everywhere, proposal(everywhere, Object.fromEntries(everywhere.halfBars.map((_, i) => [i, { evidence: 'progression' }]))), melody)
    expect(verdict.failures.some((f) => f.code === 'evidence' && /of the half-bars/.test(f.message))).toBe(true)
  })

  it('wants one entry per half-bar, in order', () => {
    const input = harmonyCandidates(context, melody)
    const short = proposal(input)
    short.halfBars.pop()
    expect(codes(verifyHarmony(input, short, melody))).toEqual(['complete'])
  })

  it('falls back to today’s chords and an estimated key', async () => {
    const harmony = await checkHarmony(context, melody, scriptedModel({ harmony: [{ key: null }, { key: null }, { key: null }] }).harmony, { callMs: LIMITS.callMs, stageMs: LIMITS.harmonyMs })
    expect(harmony).toMatchObject({ status: 'fallback', reason: 'gate', attempts: 3, key: null })
    expect(harmony.track).toBe(context.track)
  })
})
