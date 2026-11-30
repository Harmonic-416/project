import { describe, expect, it } from 'vitest'
import { applyMelodyEdits } from '../src/tabs/vocal/arrange/agent/applyEdits.js'
import { draftMelody } from '../src/tabs/vocal/arrange/agent/draft.js'
import { harmonyCandidates } from '../src/tabs/vocal/arrange/agent/harmonyInput.js'
import { scriptedModel } from '../src/tabs/vocal/arrange/agent/mockModel.js'
import { LIMITS, arrangeWithAgent, checkMelody } from '../src/tabs/vocal/arrange/agent/orchestrate.js'
import { HARMONY_SYSTEM, MELODY_SYSTEM, renderHarmonyPrompt, renderMelodyPrompt } from '../src/tabs/vocal/arrange/agent/prompts.js'
import { HARMONY_PROPOSAL_SCHEMA, MELODY_EDITS_SCHEMA, validate } from '../src/tabs/vocal/arrange/agent/schema.js'
import { verifyHarmony } from '../src/tabs/vocal/arrange/agent/verifyHarmony.js'
import { verifyMelody } from '../src/tabs/vocal/arrange/agent/verifyMelody.js'
import { compareLines } from '../../worker/arranger/agent/compare.js'
import { hardSong } from './agentFixtures.js'

/**
 * The agent on a harder, longer song than Twinkle (agentFixtures.js's
 * hardSong: octave errors, guitar bleed in the rests, multi-syllable words
 * held on one note, a hummed section, a word with no note, a null scale
 * without the band's profiles). What matters live: the prompts stay a
 * sensible size, and a right answer passes the gates at the first attempt —
 * a gate that refuses good answers burns all three attempts on every song.
 */

const answer = (edits, extra = {}) => ({ edits: edits.map((e) => ({ reason: 'heard so', confidence: 0.8, ...e })), unsure: [], summary: 'Fixed what the evidence shows.', ...extra })
const codes = (verdict) => verdict.failures.map((f) => f.code)

/** The edits a careful listener would make, from what's true about the song: the octave errors, the bleed, the held words split. */
function rightEdits(song, { draft, context }) {
  const at = (seconds) => draft.notes.find((n) => n.start === context.grid.toSlot(seconds))
  const edits = []
  for (const s of song.octaveUp) edits.push({ op: 'shift_octave', id: at(s).id, octaves: -1 })
  const heldWords = new Set(song.held.map((h) => at(h.start).syllable?.word))
  for (const s of song.bleed) {
    const bleed = at(s)
    edits.push({ op: 'drop', id: bleed.id })
    // The syllables the bleed took go back to the singer: on the next note if it has none (the word ran over the rest), else on the note before.
    const syl = bleed.syllable
    if (!syl || heldWords.has(syl.word)) continue
    const i = draft.notes.indexOf(bleed)
    const next = draft.notes[i + 1]
    const target = next && !next.syllable ? next : draft.notes[i - 1]
    edits.push({ op: 'assign_syllable', id: target.id, word: syl.word, index: target === next ? syl.from : draft.notes[i - 1].syllable.from, through: syl.to })
  }
  for (const h of song.held) {
    const note = at(h.start)
    const step = Math.floor((note.end - note.start) / h.syllables / 2) * 2
    const ids = [note.id]
    for (let k = 1; k < h.syllables; k += 1) {
      edits.push({ op: 'split', id: ids[k - 1], at: note.start + k * step })
      ids.push(`${ids[k - 1]}.1`)
    }
    ids.forEach((id, k) => edits.push({ op: 'assign_syllable', id, word: note.syllable.word, index: k }))
  }
  return edits
}

/** The right chords: the song's own, as the band plays them (the model may pick off the list where the tune shows them). */
const rightChords = (song) => (prompt) => {
  const view = JSON.parse(prompt.user.split('\n')[1])
  return {
    key: { name: 'G major', tonic: 7, minor: false, reason: 'phrases end on G over G' },
    halfBars: view.halfBars.map((h) => {
      const chord = song.barChords[h.bar - 2] ?? h.baseline
      const listed = h.candidates.some((c) => c.chord === chord)
      return { bar: h.bar, half: h.half, chord, evidence: listed ? 'band' : 'melody', reason: 'the band and the tune agree', confidence: 0.9, melodyTone: null }
    }),
    unsure: [],
    summary: 'The band’s chords.',
  }
}

describe('the agent on a harder song', () => {
  it('drafts it with the evidence a listener needs', () => {
    const song = hardSong()
    const { draft } = draftMelody(song.analysis)
    expect(draft.notes.length).toBe(song.truth.length + song.bleed.length)
    expect(draft.scale).toEqual([0, 2, 4, 6, 7, 9, 11]) // G major's notes
    // Each octave error and each bleed note shows up as a leap the model is asked to look at.
    const leapIds = new Set(draft.evidence.leaps.flatMap((l) => [l.from, l.to]))
    const slot = (s) => draft.notes.find((n) => Math.abs(n.start - Math.round((s / 0.625 - 4) * 4)) <= 1)
    for (const s of [...song.octaveUp, ...song.bleed]) expect(leapIds.has(slot(s).id), `note at ${s}s`).toBe(true)
    expect(draft.evidence.dropped.map((d) => d.why)).toEqual(expect.arrayContaining(['overtone', 'short', 'bleed']))
    expect(draft.evidence.dropped.find((d) => d.why === 'bleed')).toMatchObject({ midi: 40 })
    expect(draft.evidence.unwordedRuns.length).toBeGreaterThanOrEqual(1) // the hummed section
    expect(draft.evidence.wordsUnplaced.map((id) => draft.words[id].text)).toContain('yeah')
    // A word held on one note: the draft writes all its syllables there.
    const held = draft.notes.find((n) => n.syllable && draft.words[n.syllable.word].text === 'together')
    expect(held.syllable).toEqual({ word: held.syllable.word, from: 0, to: 2 })
  })

  it('keeps the prompts a sensible size, growing with the song, not faster', () => {
    for (const repeat of [2, 4]) {
      const song = hardSong({ repeat })
      const prepared = draftMelody(song.analysis)
      const melody = renderMelodyPrompt(prepared.draft)
      const perNote = melody.length / prepared.draft.notes.length
      expect(perNote).toBeLessThan(200) // ≈ 50 tokens a note with its word: a 300-note song ≈ 15 k tokens
      expect(MELODY_SYSTEM.length + melody.length).toBeLessThan(80_000)
    }
  })

  it('passes a right melody answer at the first attempt, and the right chords after it', async () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis)
    const edits = rightEdits(song, prepared)
    expect(validate(MELODY_EDITS_SCHEMA, answer(edits))).toEqual([])
    const verdict = verifyMelody(prepared.draft, applyMelodyEdits(prepared.draft, answer(edits).edits))
    expect(verdict.failures).toEqual([])

    const agent = scriptedModel({ melody: [answer(edits)], harmony: [rightChords(song)] })
    const result = await arrangeWithAgent(song.analysis, { voicing: 'solo_ttbb', agent })
    expect(result.agent.melody).toMatchObject({ status: 'verified', attempts: 1, edits: edits.length })
    expect(result.agent.harmony).toMatchObject({ status: 'verified', attempts: 1, key: 'G major' })
    expect(result.agent.parts).toMatchObject({ crossings: 0 })

    // The tune as sung: every note at its true pitch (the split held words aside), and the held words sung a syllable a note.
    const tune = result.parts[result.melodyPart].events
    expect(tune.length).toBe(song.truth.length + song.held.reduce((s, h) => s + h.syllables - 1, 0))
    const melody = await checkMelody(prepared.draft, prepared.context, scriptedModel({ melody: [answer(edits)] }).melody, { callMs: LIMITS.callMs, stageMs: LIMITS.melodyMs })
    expect(melody.notes.filter((n) => !n.id.includes('.')).map((n) => n.midi)).toEqual(song.truth.map((n) => n.midi))
    const lyrics = tune.map((e) => e.lyric?.text).filter(Boolean).join(' ')
    expect(lyrics).toContain('the har bor wakes beau ti ful and calls my name')
    expect(lyrics).toContain('the boats that ne ver wan der home') // "der" back on its note after the bleed went
    // The chord prompt for a 46-bar song.
    const input = harmonyCandidates(prepared.context, melody)
    expect(input.halfBars.length).toBe(2 * prepared.draft.grid.measures)
    expect(HARMONY_SYSTEM.length + renderHarmonyPrompt(input).length).toBeLessThan(80_000)
  })

  it('verifies a partial fix (an octave error left) rather than throwing the good edits away', () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis)
    const edits = rightEdits(song, prepared).slice(1) // the first octave error left as heard
    const verdict = verifyMelody(prepared.draft, applyMelodyEdits(prepared.draft, answer(edits).edits))
    expect(verdict.failures).toEqual([])
    // An answer of no edits is the draft itself: nothing the gate can hold against it.
    expect(verifyMelody(prepared.draft, applyMelodyEdits(prepared.draft, [])).failures).toEqual([])
    // But an edit that makes the range worse than the draft's is refused.
    const worse = verifyMelody(prepared.draft, applyMelodyEdits(prepared.draft, answer([{ op: 'shift_octave', id: prepared.draft.notes[3].id, octaves: 2 }]).edits))
    expect(codes(worse)).toContain('range')
  })

  it('lets a bleed note that carried a word go, with the word put back on the singer’s note', () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis)
    const { draft, context } = prepared
    const bleed = draft.notes.find((n) => n.start === context.grid.toSlot(song.bleed[0]))
    expect(bleed.syllable?.from).toBeGreaterThan(0) // it took the end of the held word before it
    const before = draft.notes[draft.notes.indexOf(bleed) - 1]
    // Dropping it alone leaves the word broken: refused, with the reason.
    expect(codes(verifyMelody(draft, applyMelodyEdits(draft, answer([{ op: 'drop', id: bleed.id }]).edits)))).toEqual(['lyricsRoundTrip'])
    // With the whole word back on the held note, it passes.
    const fixed = answer([
      { op: 'drop', id: bleed.id },
      { op: 'assign_syllable', id: before.id, word: before.syllable.word, index: 0, through: 2 },
    ])
    expect(verifyMelody(draft, applyMelodyEdits(draft, fixed.edits)).failures).toEqual([])
  })

  it('works without the band’s profiles: no scale, no chord check, the melody still checked', async () => {
    const song = hardSong({ profiles: false })
    const prepared = draftMelody(song.analysis)
    expect(prepared.draft.scale).toBeNull()
    expect(prepared.draft.evidence.outOfScale).toEqual([])
    const edits = rightEdits(song, prepared)
    const agent = scriptedModel({ melody: [answer(edits)] })
    const result = await arrangeWithAgent(song.analysis, { voicing: 'ttbb', agent })
    expect(result.agent.melody).toMatchObject({ status: 'verified', attempts: 1 })
    expect(result.agent.harmony.status).toBe('skipped')
    expect(agent.calls.melody[0].user).toContain('"scale":null')
  })

  it('without the words sent: no words in the prompt, syllable edits refused, the words placed by rule', async () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis, { sendWords: false })
    expect(prepared.draft.words).toBeNull()
    expect(renderMelodyPrompt(prepared.draft)).not.toMatch(/beautiful|morning|"syl"/)
    const melodyOnly = rightEdits(song, draftMelody(song.analysis)).filter((e) => e.op === 'shift_octave' || e.op === 'drop')
    const agent = scriptedModel({ melody: [answer(melodyOnly)], harmony: [rightChords(song)] })
    const result = await arrangeWithAgent(song.analysis, { voicing: 'ttbb', agent, sendWords: false })
    expect(result.agent.melody).toMatchObject({ status: 'verified', attempts: 1 })
    expect(result.parts[result.melodyPart].events.filter((e) => e.lyric).length).toBeGreaterThan(50)
  })
})

describe('replay.js’s comparison with the plain arranger', () => {
  it('lists every melody edit, and the half-bars whose chord differs from the baseline', async () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis)
    const edits = rightEdits(song, prepared)
    // The model's chords, but Em for C in bar 7's first half (off the list, for the tune's G on the downbeat: Em's third).
    const chords = (prompt) => {
      const proposal = rightChords(song)(prompt)
      return { ...proposal, halfBars: proposal.halfBars.map((h) => (h.bar === 7 && h.half === 0 ? { ...h, chord: 'Em', evidence: 'melody', reason: 'the tune holds G, its third' } : h)) }
    }
    let detail = null
    const result = await arrangeWithAgent(song.analysis, { voicing: 'ttbb', agent: scriptedModel({ melody: [answer(edits)], harmony: [chords] }), onDetail: (d) => (detail = d) })
    expect(result.agent).not.toHaveProperty('halfBars') // the stored report stays small
    const text = compareLines(detail).join('\n')
    expect(text).toMatch(/^Melody: verified after 1 attempt; \d+ edits; 181 notes in the draft/)
    expect(text).toMatch(/bar {3}4, beat 1 {4} shift_octave {4}n9 \[D6\]: moved down an octave/)
    expect(result.agent.harmony.status, JSON.stringify(result.agent.harmony.failures)).toBe('verified')
    expect(text).toMatch(/Chords: verified after 1 attempt, key G major; 1 of 92 half-bars differ from the baseline/)
    expect(text).toMatch(/\n {2}7 {10}C {8}Em {2}← melody: the tune holds G, its third/)
    expect(compareLines(detail, { all: true }).filter((l) => /^ {2}\d+½? /.test(l))).toHaveLength(92)
  })
})

describe('the harmony gate on a real-sounding tune', () => {
  it('accepts the band’s chords under quarter-note passing tones a semitone from the chord', async () => {
    const song = hardSong()
    const prepared = draftMelody(song.analysis)
    const melody = await checkMelody(prepared.draft, prepared.context, scriptedModel({ melody: [answer(rightEdits(song, prepared))] }).melody, { callMs: LIMITS.callMs, stageMs: LIMITS.melodyMs })
    const input = harmonyCandidates(prepared.context, melody)
    const proposal = rightChords(song)({ user: renderHarmonyPrompt(input) })
    expect(validate(HARMONY_PROPOSAL_SCHEMA, proposal)).toEqual([])
    expect(verifyHarmony(input, proposal, melody).failures).toEqual([])
  })
})
