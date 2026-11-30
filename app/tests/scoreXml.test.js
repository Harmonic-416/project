import { describe, expect, it } from 'vitest'
import { loadGuitarNotation, scoreNotes } from '../src/tabs/guitar/notation/loadGuitarNotation.js'
import { buildTimeline } from '../src/tabs/guitar/song/follow/songTimeline.js'
import { partXml, scoreXml } from '../src/tabs/guitar/song/transcribe/scoreXml.js'

const load = (xml) => loadGuitarNotation(new TextEncoder().encode(xml).buffer, 'draft.musicxml')

describe('the drafts’ score writer', () => {
  it('writes a melody over a ringing bass, with the frets and a capo kept', async () => {
    // Capo 2: the open A string sounds B2, string 1 fret 3 sounds A4.
    const events = [
      { start: 0, end: 4, midi: 69, string: 1, fret: 3, voice: 1 },
      { start: 4, end: 8, midi: 71, string: 1, fret: 5, voice: 1 },
      { start: 0, end: 8, midi: 47, string: 5, fret: 0, voice: 2 },
      { start: 8, end: 16, midi: 54, string: 4, fret: 2, voice: 2 },
    ]
    const xml = scoreXml([{ id: 'P1', name: 'Guitar', xml: partXml(events, { id: 'P1', beatsPerBar: 4, measures: 1, tab: true, capo: 2, tempo: 90 }) }])
    const notation = await load(xml)
    expect(notation.tab.parts.map((p) => p.status)).toEqual(['kept'])
    const staff = notation.score.tracks[0].staves[0]
    expect(staff.capo).toBe(2)
    expect(staff.bars[0].voices.filter((v) => v.beats.some((b) => !b.isEmpty && b.notes.length))).toHaveLength(2)
    // What sounds is the capo plus the string plus the fret.
    expect(scoreNotes(notation.score).map((n) => n.realValue).sort((a, b) => a - b)).toEqual([47, 54, 69, 71])

    // The practice modes see the melody and the bass starting together as one moment.
    const timeline = buildTimeline(notation.score, { trackIndex: 0 })
    expect(timeline.entries.map((e) => e.notes.map((n) => n.midi).sort((a, b) => a - b))).toEqual([[47, 69], [71], [54]])
  })

  it('ties a note held over the bar line instead of cutting it', async () => {
    const events = [
      { start: 0, end: 12, midi: 60 },
      { start: 12, end: 20, midi: 64 }, // a half note from beat 4: ties into bar 2
      { start: 20, end: 32, midi: 67 },
    ]
    const xml = scoreXml([{ id: 'P1', name: 'All notes heard', xml: partXml(events, { id: 'P1', beatsPerBar: 4, measures: 2 }) }])
    expect(xml).toContain('<tie type="start"/>')
    const notation = await load(xml)
    expect(notation.tab.parts.map((p) => p.status)).toEqual(['tabbed'])
    const beats = notation.score.tracks[0].staves[0].bars.flatMap((bar) => bar.voices[0].beats)
    expect(beats.filter((b) => b.isRest)).toHaveLength(0)
    const tied = scoreNotes(notation.score).filter((n) => n.isTieDestination)
    expect(tied.map((n) => n.realValue)).toEqual([64])
    // Struck three times, not four.
    expect(buildTimeline(notation.score, { trackIndex: 0 }).entries).toHaveLength(3)
  })

  it('puts chord names on the accompaniment', async () => {
    const events = [
      { start: 0, end: 16, midi: 64, string: 1, fret: 0, voice: 1 },
      { start: 0, end: 8, midi: 48, string: 5, fret: 3, voice: 2 },
      { start: 8, end: 16, midi: 43, string: 6, fret: 3, voice: 2 },
    ]
    const harmonies = [
      { slot: 0, xml: '<harmony><root><root-step>C</root-step></root><kind text="">major</kind></harmony>' },
      { slot: 8, xml: '<harmony><root><root-step>G</root-step></root><kind text="">major</kind></harmony>' },
    ]
    const notation = await load(scoreXml([{ id: 'P1', name: 'Guitar', xml: partXml(events, { id: 'P1', beatsPerBar: 4, measures: 1, tab: true, harmonies }) }]))
    const names = notation.score.tracks[0].staves[0].bars[0].voices.flatMap((v) => v.beats.map((b) => b.chord?.name ?? null)).filter(Boolean)
    expect(names).toEqual(['C', 'G'])
  })

  it('draws a chord change under a held note or rest on its own beat, not at the next note', async () => {
    // One voice: a whole note C4 (bar 1), then a half-note rest and a held G4 tied over the bar line.
    const events = [
      { start: 0, end: 16, midi: 60 },
      { start: 24, end: 40, midi: 67 },
    ]
    const harmony = (step) => ({ xml: `<harmony><root><root-step>${step}</root-step></root><kind>major</kind></harmony>` })
    const harmonies = [
      { slot: 0, ...harmony('C') },
      { slot: 8, ...harmony('F') }, // beat 3 of bar 1, under the whole note
      { slot: 20, ...harmony('A') }, // beat 2 of bar 2, inside the rest
      { slot: 32, ...harmony('G') }, // bar 3's downbeat, under the tied G4
      { slot: 36, ...harmony('D') }, // beat 2 of bar 3, under the same tied note
    ]
    const xml = partXml(events, { id: 'P1', beatsPerBar: 4, measures: 3, harmonies })
    // Where each chord name sits: the position (sixteenths from bar 1) of the note or rest it comes before.
    const at = []
    let cursor = 0
    for (const [el] of xml.matchAll(/<harmony>.*?<\/harmony>|<note>.*?<\/note>|<backup>.*?<\/backup>/g)) {
      if (el.startsWith('<harmony>')) at.push([el.match(/<root-step>(\w)/)[1], cursor])
      else if (el.startsWith('<note>') && !el.includes('<chord/>')) cursor += Number(el.match(/<duration>(\d+)/)[1])
    }
    expect(at).toEqual([['C', 0], ['F', 8], ['A', 20], ['G', 32], ['D', 36]])
    expect(xml).not.toContain('<offset>')
    // The whole note is now two tied half notes; the held G4 is still one note, tied through.
    const bar1 = xml.match(/<measure number="1">(.*?)<\/measure>/)[1]
    expect([...bar1.matchAll(/<type>(\w+)<\/type>/g)].map((m) => m[1])).toEqual(['half', 'half'])
    expect(bar1.match(/<tie type="start"\/>/g)).toHaveLength(1)
    const notation = await load(scoreXml([{ id: 'P1', name: 'Guitar', xml }]))
    // Struck twice (C4, G4): the splits are ties, not new notes.
    expect(buildTimeline(notation.score, { trackIndex: 0 }).entries).toHaveLength(2)
    const names = notation.score.tracks[0].staves[0].bars.flatMap((bar) => bar.voices[0].beats.map((b) => b.chord?.name ?? null)).filter(Boolean)
    expect(names).toEqual(['C', 'F', 'A', 'G', 'D'])
  })

  it('writes the same bars as before when every chord change starts a note', () => {
    const events = [
      { start: 0, end: 8, midi: 60 },
      { start: 8, end: 16, midi: 67 },
    ]
    const harmonies = [
      { slot: 0, xml: '<harmony><root><root-step>C</root-step></root><kind>major</kind></harmony>' },
      { slot: 8, xml: '<harmony><root><root-step>G</root-step></root><kind>major</kind></harmony>' },
    ]
    const xml = partXml(events, { id: 'P1', beatsPerBar: 4, measures: 1, harmonies })
    expect(xml).not.toContain('<tie ')
    expect([...xml.matchAll(/<type>(\w+)<\/type>/g)].map((m) => m[1])).toEqual(['half', 'half'])
  })
})
