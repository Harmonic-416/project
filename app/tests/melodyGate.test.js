import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { arrangeSong, writeParts } from '../src/tabs/vocal/arrange/arrange.js'
import { applyMelodyEdits } from '../src/tabs/vocal/arrange/agent/applyEdits.js'
import { draftMelody } from '../src/tabs/vocal/arrange/agent/draft.js'
import { sha256 } from '../src/tabs/vocal/arrange/agent/hash.js'
import { describeEdit } from '../src/tabs/vocal/arrange/agent/report.js'
import { scriptedModel } from '../src/tabs/vocal/arrange/agent/mockModel.js'
import { LIMITS, arrangeWithAgent, checkMelody, melodyEvents } from '../src/tabs/vocal/arrange/agent/orchestrate.js'
import { MELODY_EDITS_SCHEMA, validate } from '../src/tabs/vocal/arrange/agent/schema.js'
import { assertMelody, lyricsOf, verifyMelody } from '../src/tabs/vocal/arrange/agent/verifyMelody.js'
import { TWINKLE_NOTES, checkArrangement, twinkle, wordsEachBeat } from './agentFixtures.js'

const answer = (edits, extra = {}) => ({ edits: edits.map((e) => ({ reason: 'test', confidence: 0.8, ...e })), unsure: [], summary: '', ...extra })
const run = (prepared, hooks) => checkMelody(prepared.draft, prepared.context, hooks.melody, { callMs: LIMITS.callMs, stageMs: LIMITS.melodyMs })
const gate = (draft, edits) => verifyMelody(draft, applyMelodyEdits(draft, edits.map((e) => ({ reason: 'test', confidence: 0.8, ...e }))))
const codes = (verdict) => verdict.failures.map((f) => f.code)

describe('the melody draft', () => {
  it('is today’s tune with ids, bars and beats, and the words on it', () => {
    const { draft } = draftMelody({ ...twinkle(), words: wordsEachBeat(['Twinkle', 'twinkle']) })
    expect(draft.notes.map((n) => n.midi)).toEqual(TWINKLE_NOTES)
    expect(draft.notes[0]).toMatchObject({ id: 'n0', bar: 2, beat: 1, start: 16, end: 20, midi: 60, syllable: { word: 0, from: 0, to: 1 } }) // "Twinkle" on one beat: the whole word
    expect(draft.notes[1]).toMatchObject({ id: 'n1', bar: 2, beat: 2, syllable: { word: 1, from: 0, to: 0 } }) // the last word runs on: "twin-" …
    expect(draft.notes[2].syllable).toEqual({ word: 1, from: 1, to: 1 }) // … "-kle"
    expect(draft.words[0]).toMatchObject({ id: 0, text: 'Twinkle', start: 16, syllables: ['Twin', 'kle'] })
    expect(draft.grid).toMatchObject({ beatsPerBar: 4, slotsPerBeat: 4, bpm: 120 })
  })

  it('points out a leap that may be an octave error', () => {
    const { draft } = draftMelody(twinkle({ octaveUp: 2 })) // G4 heard as G5, between two Cs
    expect(draft.evidence.leaps).toContainEqual({ from: 'n1', to: 'n2', semitones: 19 })
  })
})

describe('the melody gate', () => {
  it('golden: an octave error fixed by one edit, verified at the first attempt', async () => {
    const song = twinkle({ octaveUp: 8, profiles: true }) // the F after the first phrase heard an octave up
    const prepared = draftMelody(song)
    expect(prepared.draft.notes[7].midi).toBe(77)
    const hooks = scriptedModel({ melody: [answer([{ op: 'shift_octave', id: 'n7', octaves: -1, confidence: 0.9 }])] })
    const melody = await run(prepared, hooks)
    expect(melody).toMatchObject({ status: 'verified', attempts: 1 })
    expect(melody.notes.map((n) => n.midi)).toEqual(TWINKLE_NOTES)
    expect(melody.notes[7].confidence).toBe(0.9)
    expect(melody.notes[6].confidence).toBe(1)

    // Through the whole arranger: the tune as sung.
    const result = await arrangeWithAgent(song, { voicing: 'ttbb', agent: scriptedModel({ melody: [answer([{ op: 'shift_octave', id: 'n7', octaves: -1 }])] }) })
    checkArrangement(result, song, { voicing: 'ttbb', melodyPart: 0 })
    expect(result.agent.melody).toMatchObject({ status: 'verified', edits: 1 })
    expect(result.agent.melody.changes[0]).toMatchObject({ bar: 4, beat: 1, what: 'moved down an octave' })
  })

  it('golden: a word on the wrong note is refused, then three syllables on a split note are verified', async () => {
    const song = { ...twinkle(), words: wordsEachBeat(['Yesterday', 'all', 'my', 'troubles']) }
    const prepared = draftMelody(song)
    expect(prepared.draft.notes[0].syllable).toEqual({ word: 0, from: 0, to: 2 }) // today's path: the whole word on one note
    const hooks = scriptedModel({
      melody: [
        answer([{ op: 'assign_syllable', id: 'n1', word: 0, index: 2 }]), // "day" on the note "all" is sung on
        answer([
          { op: 'split', id: 'n0', at: 18 },
          { op: 'split', id: 'n0.1', at: 19 },
          { op: 'assign_syllable', id: 'n0', word: 0, index: 0 },
          { op: 'assign_syllable', id: 'n0.1', word: 0, index: 1 },
          { op: 'assign_syllable', id: 'n0.1.1', word: 0, index: 2 },
        ]),
      ],
    })
    const melody = await run(prepared, hooks)
    expect(melody).toMatchObject({ status: 'verified', attempts: 2 })
    expect(hooks.calls.melody[1].user).toContain('[lyricsRoundTrip]')
    expect(hooks.calls.melody[1].user).toContain('Your edits were rejected')
    expect(melody.notes.slice(0, 4).map((n) => [n.id, n.start, n.end, n.lyric?.text, n.lyric?.syllabic])).toEqual([
      ['n0', 16, 18, 'Yes', 'begin'],
      ['n0.1', 18, 19, 'ter', 'middle'],
      ['n0.1.1', 19, 20, 'day', 'end'],
      ['n1', 20, 24, 'all', 'single'],
    ])
  })

  it('rejects edits out of bounds, each with its code, and falls back to the draft after three bad answers', async () => {
    const prepared = draftMelody(twinkle())
    const { draft } = prepared
    const rejectedCode = (edit) => applyMelodyEdits(draft, [{ reason: 'x', confidence: 0.5, ...edit }]).rejected[0]?.code
    expect(rejectedCode({ op: 'set_pitch', id: 'n3', midi: draft.notes[3].midi + 5 })).toBe('bounds')
    expect(rejectedCode({ op: 'retime', id: 'n3', start: draft.notes[3].start - 2 })).toBe('bounds') // into n2
    expect(rejectedCode({ op: 'shift_octave', id: 'n3', octaves: 3 })).toBe('bounds')
    expect(rejectedCode({ op: 'drop', id: 'n99' })).toBe('unknown_id')
    expect(rejectedCode({ op: 'insert', id: 'n3', midi: 60 })).toBe('unknown_op')
    expect(rejectedCode({ op: 'merge', ids: ['n1', 'n3'] })).toBe('not_consecutive')
    expect(rejectedCode({ op: 'split', id: 'n3', at: draft.notes[3].start })).toBe('bounds')
    expect(rejectedCode({ op: 'assign_syllable', id: 'n3', word: 0, index: 0 })).toBe('words_off') // no words in this song
    // The schema refuses an insert and an octave of 3 before anything is applied.
    expect(validate(MELODY_EDITS_SCHEMA, answer([{ op: 'insert', id: 'n3' }])).length).toBeGreaterThan(0)
    expect(validate(MELODY_EDITS_SCHEMA, answer([{ op: 'shift_octave', id: 'n3', octaves: 3 }])).length).toBeGreaterThan(0)
    expect(validate(MELODY_EDITS_SCHEMA, answer([{ op: 'shift_octave', id: 'n3', octaves: -1 }]))).toEqual([])
    expect(codes(gate(draft, [{ op: 'set_pitch', id: 'n3', midi: 72 }]))).toEqual(['ops'])

    const hooks = scriptedModel({
      melody: [answer([{ op: 'set_pitch', id: 'n3', midi: 72 }]), answer([{ op: 'insert', id: 'n3' }]), answer([{ op: 'drop', id: 'n99' }])],
    })
    const melody = await run(prepared, hooks)
    expect(melody).toMatchObject({ status: 'fallback', attempts: 3, reason: 'gate' })
    expect(hooks.calls.melody[2].user).toContain('[schema]')
    expect(melody.failures.map((f) => f.code)).toEqual(['ops'])
    expect(melody.notes.map(({ id, start, end, midi }) => ({ id, start, end, midi }))).toEqual(draft.notes.map(({ id, start, end, midi }) => ({ id, start, end, midi })))
  })

  it('remembers each edited note as it was, for the report', () => {
    const { draft } = draftMelody(twinkle())
    const { applied } = applyMelodyEdits(draft, [
      { op: 'set_pitch', id: 'n3', midi: 69, reason: 'x', confidence: 0.5 },
      { op: 'shift_octave', id: 'n4', octaves: 1, reason: 'x', confidence: 0.5 },
    ])
    expect(applied.find((e) => e.op === 'set_pitch').from).toEqual({ start: draft.notes[3].start, end: draft.notes[3].end, midi: 67 })
    expect(describeEdit(applied.find((e) => e.op === 'set_pitch'))).toBe('changed from G4 to A4')
    expect(applied.find((e) => e.op === 'shift_octave').from.midi).toBe(draft.notes[4].midi)
  })

  it('refuses a rewritten melody: half the notes dropped', () => {
    const { draft } = draftMelody(twinkle())
    const drops = draft.notes.filter((_, i) => i % 2).map((n) => ({ op: 'drop', id: n.id }))
    expect(codes(gate(draft, drops))).toContain('budget')
  })

  it('refuses edits that make the tune leap, wander out of range or leave the scale', () => {
    const { draft } = draftMelody(twinkle({ profiles: true }))
    expect(codes(gate(draft, [{ op: 'shift_octave', id: 'n3', octaves: 2 }]))).toEqual(expect.arrayContaining(['range', 'leaps']))
    expect(codes(gate(draft, [{ op: 'set_pitch', id: 'n3', midi: 68 }]))).toEqual(['scale']) // G → G#: out of C major
    expect(gate(draft, [{ op: 'merge', ids: ['n0', 'n1'] }]).ok).toBe(true)
  })

  it('changes nothing with no edits, and the refactored arranger writes what arrangeSong writes', () => {
    const song = { ...twinkle({ profiles: true }), words: wordsEachBeat(['Twinkle', 'twinkle', 'little', 'star']) }
    const { draft, context } = draftMelody(song)
    const same = applyMelodyEdits(draft, [])
    expect(same.notes).toEqual(draft.notes.map((n) => ({ id: n.id, start: n.start, end: n.end, midi: n.midi, ...(n.syllable ? { syllable: n.syllable } : {}), confidence: 1 })))
    expect(verifyMelody(draft, same).ok).toBe(true)
    for (const voicing of ['ttbb', 'solo_ttbb', 'satb']) {
      const notes = lyricsOf(same.notes, context.wordsOnGrid)
      const written = writeParts({ melody: melodyEvents({ notes }), track: context.track, grid: context.grid }, { voicing, title: 'T' })
      expect(written).toEqual(arrangeSong(song, { voicing, title: 'T' }))
    }
  })

  it('fingerprints the verified melody, and notices a change after the gate', async () => {
    expect(sha256('')).toBe(createHash('sha256').update('').digest('hex'))
    const text = 'Twinkle, twinkle — ✨ '.repeat(9)
    expect(sha256(text)).toBe(createHash('sha256').update(text).digest('hex'))

    const melody = await run(draftMelody(twinkle()), scriptedModel({ melody: [answer([])] }))
    expect(() => assertMelody(melody)).not.toThrow()
    melody.notes[3].midi += 1
    expect(() => assertMelody(melody)).toThrow(/changed after the gate/)
  })
})
