import { describe, expect, it } from 'vitest'
import { VOICINGS, arrangeSong } from '../src/tabs/vocal/arrange/arrange.js'
import { BASS_COSTS, bassEmission, bassLine, bassTransition } from '../src/tabs/vocal/arrange/bassLine.js'
import { STYLES, cell } from '../src/tabs/vocal/arrange/patterns.js'
import { band, plan, sections } from '../src/tabs/vocal/arrange/texture.js'
import { UPPER_COSTS, chordParts, motionCost, parallelCost, spanContext, voiceUppers, voicingCost } from '../src/tabs/vocal/arrange/uppers.js'
import { chordId } from '../src/tabs/guitar/song/transcribe/chords.js'
import { listParts } from '../src/tabs/vocal/notation/partFilter.js'

const chord = (root, kind = 'major') => ({ root, kind, id: chordId(root, kind) })
const C = chord(0)
const F = chord(5)
const G = chord(7)
const Am = chord(9, 'minor')
const flat = (costs) => ({ ...costs, register: 0, edge: 0 })

describe('the bass line', () => {
  const costs = flat(BASS_COSTS)
  const ctx = { chordAt: () => C, perBar: 16, costs, centre: 48 }

  it('wants the root on the downbeat, and the root or fifth on a weak slot', () => {
    const down = { start: 0, end: 4 }
    const weak = { start: 6, end: 8 }
    const at = (slot, p) => bassEmission(slot, p, ctx)
    expect(at(down, 48)).toBe(0) // C
    expect(at(down, 52)).toBe(BASS_COSTS.downbeatNonRoot) // E: an inversion
    expect(at(down, 53)).toBe(BASS_COSTS.strongNonChord) // F: not in the chord
    expect(at(weak, 43)).toBe(0) // G, the fifth
    expect(at(weak, 52)).toBe(BASS_COSTS.weakOtherTone) // E
    expect(at(weak, 50)).toBe(BASS_COSTS.weakNonChord) // D: a passing note
    expect(at(weak, 42)).toBe(BASS_COSTS.strongNonChord) // F#: a semitone off the G, ruled out
  })

  it('keeps out of octaves with the tune, and of its way', () => {
    const tune = [{ start: 4, end: 8, midi: 67 }]
    const onTheFifth = bassEmission({ start: 4, end: 8 }, 43, { ...ctx, tune, room: 0 })
    expect(onTheFifth).toBe(BASS_COSTS.octavesWithTune)
    // A bass too close under the tune leaves the parts between no room (capped below a downbeat off the root).
    const crowded = bassEmission({ start: 0, end: 4 }, 60, { ...ctx, tune: [{ start: 0, end: 4, midi: 64 }], room: 10 })
    expect(crowded).toBe(BASS_COSTS.crowdMax)
  })

  it('charges leaps, and pays for a step into the next chord', () => {
    const c = { start: 0, end: 4 }
    const d = { start: 4, end: 8 }
    expect(bassTransition(c, 48, d, 57, ctx)).toBeCloseTo(costs.motion * 9 + BASS_COSTS.leapOverFifth)
    expect(bassTransition(c, 48, d, 62, ctx)).toBeCloseTo(costs.motion * 14 + BASS_COSTS.leapOverFifth + BASS_COSTS.leapOverOctave)
    // A (not in C) on the last eighth of a C bar, stepping down to G on the next bar's G chord: the approach note.
    const chordAt = (slot) => (slot < 16 ? C : G)
    const approach = bassTransition({ start: 14, end: 16 }, 45, { start: 16, end: 20 }, 43, { ...ctx, chordAt })
    expect(approach).toBeCloseTo(costs.motion * 2 + BASS_COSTS.approach - (BASS_COSTS.weakNonChord - BASS_COSTS.passing))
  })

  it('never moves with the tune into parallel octaves or fifths', () => {
    const tune = [
      { start: 0, end: 4, midi: 60 },
      { start: 4, end: 8, midi: 62 },
    ]
    const a = { start: 0, end: 4 }
    const b = { start: 4, end: 8 }
    expect(bassTransition(a, 48, b, 50, { ...ctx, tune })).toBeCloseTo(costs.motion * 2 + BASS_COSTS.parallelOctave)
    expect(bassTransition(a, 41, b, 43, { ...ctx, tune })).toBeCloseTo(costs.motion * 2 + BASS_COSTS.parallelFifth)
    expect(bassTransition(a, 48, b, 47, { ...ctx, tune })).toBeCloseTo(costs.motion * 1) // contrary motion
  })

  it('writes roots on the downbeats, in range, without big leaps', () => {
    const chords = [C, F, G, C, Am, F, G, C]
    const chordAt = (slot) => chords[Math.floor(slot / 16)]
    const slots = []
    for (let bar = 0; bar < chords.length; bar += 1) for (const [on, dur, syllable] of cell('ostinato', 4, 3).bass) slots.push({ start: bar * 16 + on, end: bar * 16 + on + dur, syllable })
    const line = bassLine(slots, { chordAt, perBar: 16, low: 38, high: 57 })
    expect(line).toHaveLength(slots.length)
    for (const e of line) {
      expect(e.midi).toBeGreaterThanOrEqual(38)
      expect(e.midi).toBeLessThanOrEqual(57)
      expect(e.lyric.text).toBe('dm')
      if (e.start % 16 === 0) expect(e.midi % 12, `bar ${e.start / 16}`).toBe(chordAt(e.start).root)
    }
    for (let i = 1; i < line.length; i += 1) expect(Math.abs(line[i].midi - line[i - 1].midi)).toBeLessThanOrEqual(12)
  })
})

describe('the upper parts', () => {
  const costs = flat(UPPER_COSTS)
  const voices = [
    { low: 50, high: 69 },
    { low: 47, high: 65 },
    { low: 43, high: 62 },
  ]
  const span = { start: 0, end: 16, chord: C }
  const ctx = spanContext(span, { tune: [], bass: [{ start: 0, end: 16, midi: 36 }] })
  const cost = (pitches, options = {}) => voicingCost(pitches, ctx, voices, { costs, ...options })

  it('knows a chord’s functions', () => {
    expect(chordParts(chord(7, '7'))).toMatchObject({ root: 7, third: 11, fifth: 2, seventh: 5 })
    expect(chordParts(chord(2, 'sus4'))).toMatchObject({ third: null })
  })

  it('charges crossing, a missing third, mud low down and a far-off bass', () => {
    expect(cost([64, 64, 60])).toBeGreaterThanOrEqual(UPPER_COSTS.crossing)
    // G C G over a C bass: no third (a bass a twelfth or more below the uppers is charged too).
    const near = spanContext(span, { tune: [], bass: [{ start: 0, end: 16, midi: 48 }] })
    expect(voicingCost([67, 60, 55], near, voices, { costs }) - voicingCost([67, 64, 60], near, voices, { costs })).toBeCloseTo(UPPER_COSTS.missingThird)
    expect(cost([67, 64, 60]) - cost([60, 55, 52])).toBeCloseTo(UPPER_COSTS.farDivorced)
    // Close at the bottom: a major second under MIDI 52.
    const low = spanContext(span, { tune: [], bass: [{ start: 0, end: 16, midi: 31 }] })
    expect(voicingCost([55, 50, 48], low, voices, { costs }) - voicingCost([55, 52, 48], low, voices, { costs })).toBeCloseTo(UPPER_COSTS.mud + UPPER_COSTS.missingThird)
  })

  it('keeps the backing under a soloist', () => {
    const solo = spanContext(span, { tune: [{ start: 0, end: 16, midi: 64 }], bass: [{ start: 0, end: 16, midi: 48 }] })
    const above = voicingCost([67, 60, 55], solo, voices, { costs })
    const under = voicingCost([60, 55, 52], solo, voices, { costs })
    expect(above - under).toBeGreaterThanOrEqual(UPPER_COSTS.atLead - 1)
  })

  it('charges parallel fifths and octaves, not contrary or oblique motion', () => {
    expect(parallelCost([[60, 62], [53, 55]])).toBe(UPPER_COSTS.parallelFifth)
    expect(parallelCost([[60, 62], [48, 50]])).toBe(UPPER_COSTS.parallelOctave)
    expect(parallelCost([[60, 62], [53, 52]])).toBe(0)
    expect(parallelCost([[60, 62], [53, 53]])).toBe(0)
    expect(parallelCost([[60, 62], [null, 50]])).toBe(0)
  })

  it('rewards a held common tone', () => {
    const held = motionCost([67, 64, 60], [67, 64, 60], { ...ctx, bassBefore: null, bassAt: null, tuneBefore: null, tuneAt: null }, costs)
    expect(held).toBe(3 * UPPER_COSTS.heldTone)
  })

  it('voices C – F – G – C over a fixed bass without parallels, crossing or missing thirds', () => {
    const chords = [C, F, G, C]
    const bass = chords.map((c, i) => ({ start: i * 16, end: (i + 1) * 16, midi: 36 + c.root + (c.root > 4 ? 0 : 12) }))
    const spans = chords.map((c, i) => ({ start: i * 16, end: (i + 1) * 16, chord: c }))
    const voiced = voiceUppers(spans, voices, { tune: [], bass })
    voiced.forEach((pitches, i) => {
      const { tones, third } = chordParts(chords[i])
      expect(pitches.every((p) => tones.includes(p % 12))).toBe(true)
      expect(pitches.some((p) => p % 12 === third)).toBe(true)
      expect(pitches[0]).toBeGreaterThan(pitches[1])
      expect(pitches[1]).toBeGreaterThan(pitches[2])
      expect(pitches[2]).toBeGreaterThan(bass[i].midi)
      if (i) {
        const moves = [...pitches.map((p, k) => [voiced[i - 1][k], p]), [bass[i - 1].midi, bass[i].midi]]
        expect(parallelCost(moves), `into chord ${i}`).toBe(0)
      }
    })
  })
})

describe('the form and the patterns', () => {
  it('picks the texture by tempo', () => {
    expect(band(70)).toBe('slow')
    expect(band(80)).toBe('mid')
    expect(band(110)).toBe('mid')
    expect(band(126)).toBe('fast')
  })

  it('labels repeated windows alike, even off the four-bar grid', () => {
    // Bars 1–4 one phrase (P), bars 5–7 another (Q), bars 8–11 P again; a beat per chord and a tune note per beat.
    const P = [[0, 4], [5, 9], [7, 11], [0, 7]]
    const Q = [[9, 0], [5, 2], [7, 2]]
    const bars = [[0, 0], ...P, ...Q, ...P]
    const chords = bars.flatMap(([root]) => Array(4).fill(chordId(root, 'major')))
    const tune = bars.flatMap(([, pc], b) => [pc, (pc + b) % 12, pc, null])
    const windows = sections(chords, tune, { beatsPerBar: 4, from: 1, to: bars.length, windowBars: 4 })
    expect(windows.map((w) => [w.start, w.end, w.label])).toEqual([
      [1, 5, 'A'],
      [5, 8, 'B'],
      [8, 12, 'A'],
    ])
  })

  it('plans a light first verse, the groove, a lift for livelier sections, block harmony to finish and a held chord', () => {
    const windows = [
      { start: 1, end: 5, label: 'A', energy: 6 },
      { start: 5, end: 9, label: 'B', energy: 9 },
      { start: 9, end: 13, label: 'A', energy: 6 },
      { start: 13, end: 17, label: 'B', energy: 9 },
      { start: 17, end: 21, label: 'A', energy: 6 },
    ]
    const bars = plan(windows, { bpm: 100, measures: 22, lastTuneBar: 20 })
    expect(bars[0]).toMatchObject({ style: 'pad', light: true }) // before the tune, as its first verse
    expect(bars[1]).toMatchObject({ style: 'pad', light: true })
    expect(bars[5].style).toBe('strum') // the livelier label, lifted
    expect(bars[9].style).toBe('ostinato')
    expect(bars[17].style).toBe('homophony')
    expect(bars[21].style).toBe('tag')
    expect(plan(windows, { bpm: 70, measures: 22, lastTuneBar: 20 })[9].style).toBe('pad')
    expect(plan(windows, { bpm: 130, measures: 22, lastTuneBar: 20 })[5].style).toBe('stab')
  })

  it('has a cell for every style and meter, inside the cell, one note at a time per part', () => {
    for (const style of STYLES) {
      for (const meter of [2, 3, 4, 5, 6]) {
        for (const uppers of [0, 1, 2, 3]) {
          const c = cell(style, meter, uppers)
          expect(c.uppers).toHaveLength(uppers)
          for (const notes of [c.bass, ...c.uppers]) {
            expect(notes.length).toBeGreaterThan(0)
            notes.forEach(([on, dur], i) => {
              expect(dur).toBeGreaterThan(0)
              expect(on + dur, `${style} in ${meter}`).toBeLessThanOrEqual(c.beats * 4)
              if (i) expect(on).toBeGreaterThanOrEqual(notes[i - 1][0] + notes[i - 1][1])
            })
          }
        }
      }
    }
    expect(() => cell('polka', 4, 3)).toThrow()
  })
})

describe('arranging a song with the texture', () => {
  // "Twinkle, Twinkle" in C, four times over (16 bars), at 100 BPM: a beat (0.6 s) a note, the last of each phrase held.
  const TUNE = [60, 60, 67, 67, 69, 69, 67, null, 65, 65, 64, 64, 62, 62, 60, null]
  const CHORDS = [C, C, C, C, F, F, C, C, F, F, C, C, G, G, C, C]
  const beat = 0.6
  function song(repeats = 4) {
    const notes = []
    for (let r = 0; r < repeats; r += 1) {
      TUNE.forEach((pitch, i) => {
        if (pitch === null) return
        const held = TUNE[i + 1] === null
        notes.push({ startTimeSeconds: 4 * beat + (r * 16 + i) * beat, durationSeconds: held ? 1.9 * beat : 0.9 * beat, pitchMidi: pitch, amplitude: 0.6 })
      })
    }
    const total = 4 + repeats * 16 + 12
    const beats = Array.from({ length: total }, (_, i) => i * beat)
    const chords = [C, C, C, C, ...Array.from({ length: repeats }, () => CHORDS).flat(), ...Array(12).fill(C)]
    return { notes, chords, bars: { beats, beatsPerBar: 4, firstDownbeat: 0 } }
  }
  const sungAt = (events, slot) => events.find((e) => e.start <= slot && e.end > slot)?.midi ?? null

  it('leaves the tune exactly as the block-harmony arranger writes it', () => {
    for (const voicing of Object.keys(VOICINGS)) {
      const texture = arrangeSong(song(), { voicing, texture: true })
      const block = arrangeSong(song(), { voicing, texture: false })
      // The same notes, rhythm and words; ensembleShift (run on every finished part) may move the two to different keys.
      const asHeard = (r) => r.parts[r.melodyPart].events.map((e) => ({ ...e, midi: e.midi - r.shift }))
      expect(asHeard(texture)).toEqual(asHeard(block))
      expect(texture.measures).toBe(block.measures)
    }
  })

  it('writes Solo + TTBB as an a cappella backing: bass first, uppers on rhythms of their own, no parallels', () => {
    const result = arrangeSong(song(), { voicing: 'solo_ttbb', title: 'Twinkle', texture: true })
    const { voices } = VOICINGS.solo_ttbb
    const backing = result.parts.slice(1)
    const perBar = 16
    const tuneBars = result.measures - 2
    // A groove: four to eight notes a bar per backing part on average, on a cappella syllables.
    const notesPerBar = backing.reduce((s, p) => s + p.events.length, 0) / backing.length / tuneBars
    expect(notesPerBar).toBeGreaterThanOrEqual(3)
    expect(notesPerBar).toBeLessThanOrEqual(8)
    const syllables = new Set(backing.flatMap((p) => p.events.map((e) => e.lyric?.text)))
    for (const s of syllables) expect(['oo', 'ah', 'dah', 'doo', 'dn', 'jen', 'jin', 'dm', 'doom', 'bah', 'dat']).toContain(s)
    expect(syllables.has('jen')).toBe(true)
    // The form: a light first verse, block harmony to finish, a held chord to end.
    expect(result.form.plan[1]).toMatchObject({ style: 'pad', light: true })
    expect(result.form.plan.at(-2).style).toBe('homophony')
    expect(result.form.plan.at(-1).style).toBe('tag')
    for (const part of backing) {
      const last = part.events.at(-1)
      expect([last.start, last.end]).toEqual([(result.measures - 1) * perBar, result.measures * perBar])
    }
    // Every slice: parts in range, the backing top to bottom; between slices, no parallel fifths or octaves anywhere.
    const onsets = [...new Set(result.parts.flatMap((p) => p.events.map((e) => e.start)))].sort((a, b) => a - b)
    let previous = null
    for (const slot of onsets) {
      const now = result.parts.map((p) => sungAt(p.events, slot))
      now.forEach((p, v) => {
        if (p === null || v === 0) return
        expect(p).toBeGreaterThanOrEqual(voices[v].low)
        expect(p).toBeLessThanOrEqual(voices[v].high)
      })
      const heard = now.slice(1).filter((p) => p !== null)
      for (let i = 1; i < heard.length; i += 1) expect(heard[i], `slot ${slot}`).toBeLessThan(heard[i - 1])
      if (previous) expect(parallelCost(now.map((p, v) => [previous[v], p])), `into slot ${slot}`).toBe(0)
      previous = now
    }
    // Backing on chord tones, but for the bass's approach notes on an offbeat and the top part's ostinato rocking up to a major chord's sixth.
    for (const [v, part] of backing.entries()) {
      for (const e of part.events) {
        const c = song().chords[Math.floor(e.start / 4)]
        const root = (c.root + result.shift + 120) % 12
        const tones = chordParts({ ...c, root }).tones
        const offbeatBass = v === 3 && e.start % 4 !== 0 && e.end - e.start <= 4
        const sixth = v === 0 && c.kind === 'major' && e.midi % 12 === (root + 9) % 12 && e.end - e.start <= 3
        if (!offbeatBass && !sixth) expect(tones, `${part.name} at ${e.start}`).toContain(e.midi % 12)
      }
    }
    // The bass on the root at every bar line, or on the third reached by step (a first inversion).
    const bassLine_ = result.parts[4].events
    bassLine_.forEach((e, i) => {
      if (e.start % perBar) return
      const c = song().chords[e.start / 4]
      const stepped = i > 0 && Math.abs(e.midi - bassLine_[i - 1].midi) <= 2 && e.midi % 12 === chordParts(c).third
      expect(e.midi % 12 === c.root || stepped, `bass at ${e.start}`).toBe(true)
    })
    expect(listParts(result.musicXml).map((p) => p.name)).toEqual(voices.map((v) => v.name))
    expect(result.musicXml).toContain('<text>jen</text>')
  })

  it('sings the words with the soloist in the final chorus only', () => {
    const base = song()
    const words = base.notes.map((n, i) => ({ text: i % 2 ? 'la' : 'lo', start: n.startTimeSeconds, end: n.startTimeSeconds + n.durationSeconds * 0.9 }))
    const result = arrangeSong({ ...base, words }, { voicing: 'solo_ttbb', texture: true })
    const homophonyFrom = result.form.plan.findIndex((b) => b.style === 'homophony') * 16
    expect(homophonyFrom).toBeGreaterThan(0)
    const tenor = result.parts[1].events
    const worded = tenor.filter((e) => ['lo', 'la'].includes(e.lyric?.text))
    expect(worded.length).toBeGreaterThan(0)
    for (const e of worded) expect(e.start).toBeGreaterThanOrEqual(homophonyFrom)
    expect(tenor.filter((e) => e.start < homophonyFrom).every((e) => !['lo', 'la'].includes(e.lyric?.text))).toBe(true)
  })

  it('keeps every bar whole in every voicing, and waltzes in 3/4', () => {
    for (const voicing of Object.keys(VOICINGS)) {
      const result = arrangeSong(song(2), { voicing, texture: true })
      for (const part of result.parts) {
        for (const e of part.events) {
          expect(e.end).toBeGreaterThan(e.start)
          expect(e.end).toBeLessThanOrEqual(result.measures * 16)
        }
        part.events.forEach((e, i) => i && expect(e.start).toBeGreaterThanOrEqual(part.events[i - 1].end))
      }
    }
    const waltz = song(2)
    waltz.bars.beatsPerBar = 3
    const result = arrangeSong(waltz, { voicing: 'satb', texture: true })
    expect(result.beatsPerBar).toBe(3)
    expect(result.parts[3].events.length).toBeGreaterThan(0)
  })
})
