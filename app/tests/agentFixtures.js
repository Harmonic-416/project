import { expect } from 'vitest'
import { VOICINGS } from '../src/tabs/vocal/arrange/arrange.js'
import { draftMelody } from '../src/tabs/vocal/arrange/agent/draft.js'
import { syllables } from '../src/tabs/vocal/arrange/lyrics.js'
import { chordId } from '../src/tabs/guitar/song/transcribe/chords.js'
import { listParts } from '../src/tabs/vocal/notation/partFilter.js'

/**
 * Shared songs and checks for the arranger's tests (arrange.test.js) and
 * its agent's (melodyGate, harmonyGate, agentOrchestrate): "Twinkle,
 * Twinkle" as Basic Pitch would hear it, and the assertions every
 * arrangement of it must pass.
 */

export const note = (start, duration, pitch, amplitude = 0.6) => ({ startTimeSeconds: start, durationSeconds: duration, pitchMidi: pitch, amplitude })
export const chord = (root, kind = 'major') => ({ root, kind, id: chordId(root, kind) })
export const C = chord(0)
export const F = chord(5)
export const G = chord(7)
export const TONES = { major: [0, 4, 7], minor: [0, 3, 7], 7: [0, 4, 7, 10] }

// "Twinkle, Twinkle" in C, a beat (0.5 s at 120 BPM) a note, the last of each phrase held two beats.
export const TWINKLE = [60, 60, 67, 67, 69, 69, 67, null, 65, 65, 64, 64, 62, 62, 60, null]
export const TWINKLE_CHORDS = [C, C, C, C, F, F, C, C, F, F, C, C, G, G, C, C]
export const TWINKLE_NOTES = TWINKLE.filter((p) => p !== null)

/** A beat's pitch profile (beatChroma's) of a chord. */
export function profileOf(c) {
  const sum = new Array(12).fill(0)
  if (c) for (const i of TONES[c.kind]) sum[(c.root + i) % 12] = 1
  const norm = Math.hypot(...sum) || 1
  return { chroma: sum.map((v) => v / norm), bass: c ? c.root : null, energy: c ? 1 : 0 }
}

/**
 * The song as arrangeAudio's analysis: { notes, chords, bars } (and
 * `profiles` with `profiles: true`). `transpose` moves it; `octaveUp`
 * (an index into TWINKLE) hears that note an octave high, as Basic Pitch
 * does an overtone.
 */
export function twinkle({ transpose = 0, profiles = false, octaveUp = null } = {}) {
  const notes = []
  TWINKLE.forEach((pitch, i) => {
    if (pitch === null) return
    const held = TWINKLE[i + 1] === null
    notes.push(note(1 + i * 0.5, held ? 0.95 : 0.45, pitch + transpose + (i === octaveUp ? 12 : 0)))
  })
  // Two bars of intro, then the tune; the chords run on beats 0 … from the first beat.
  const beats = Array.from({ length: 28 }, (_, i) => -1 + i * 0.5)
  const chords = [C, C, C, C, ...TWINKLE_CHORDS, C, C, C, C, C, C, C, C].map((c) => (c ? chord((c.root + transpose + 12) % 12, c.kind) : null))
  return { notes, chords, bars: { beats, beatsPerBar: 4, firstDownbeat: 0 }, ...(profiles ? { profiles: chords.map(profileOf) } : {}) }
}

/** Words a beat each from the first note, ("Twinkle", …) as lyrics.js's words in seconds. */
export const wordsEachBeat = (texts) => texts.map((text, i) => ({ text, start: 1 + i * 0.5, end: 1.4 + i * 0.5 }))

export const twinkleDraft = (options) => draftMelody(twinkle(options))

// ── A harder song ────────────────────────────────────────────────────────
//
// A made-up pop song in G major at 96 BPM, as Basic Pitch would hear a lead
// singer over a band: verses and choruses with words, a hummed section with
// none, eighth-note runs, quarter-note passing tones a semitone from the
// chord (B–C, F#–G), held notes at phrase ends. And what goes wrong on real
// recordings: notes heard an octave up, guitar bleed in the rests (one
// takes a syllable of the word before it), a word sung in a rest with no
// note, overtones and blips the lead line throws away, and multi-syllable
// words sung on one held note (the draft writes the whole word on it).

const G_CHORDS = { G: chord(7), C: chord(0), D: chord(2), Em: chord(4, 'minor'), Am: chord(9, 'minor') }
const VERSE = ['G', 'C', 'G', 'D', 'Em', 'C', 'Am', 'D']
const CHORUS = ['C', 'G', 'D', 'Em', 'C', 'G', 'D', 'G']
const HUM = ['Em', 'C', 'G', 'D']
// Rhythms of a four-bar phrase, in beats (the last bar holds three beats and rests one).
const PHRASE = [
  [1, 0.5, 0.5, 1, 1],
  [0.5, 0.5, 1, 2],
  [1, 0.5, 0.5, 0.5, 0.5, 1],
  [3],
]
const G_SCALE = [7, 9, 11, 0, 2, 4, 6]
// Where each bar of an eight-bar section heads (the strong notes take the chord tone nearest it).
const CONTOUR = [67, 71, 74, 72, 71, 69, 74, 66]
// Made-up words, one syllable a note; and words the singer holds on a phrase's last, long note (Basic Pitch hears one note for all their syllables).
const LYRICS = (
  'morning comes across the water slow and grey the harbor wakes and calls my name ' +
  'I keep a lantern burning in the window for the boats that never wander home again ' +
  'hold on hold on the tide is turning over every promise that we made is still alive tonight ' +
  'walking where the river bends I count the stones we left behind the evening light ' +
  'and every song we used to know comes back to me tomorrow'
).split(' ')
const HELD_WORDS = ['beautiful', 'together', 'yesterday', 'forever']

const scaleStep = (midi, up) => {
  for (let d = 1; d <= 2; d += 1) {
    const next = midi + (up ? d : -d)
    if (G_SCALE.includes(((next % 12) + 12) % 12)) return next
  }
  return midi
}
const nearestTone = (midi, c) => {
  let best = null
  for (let p = 62; p <= 76; p += 1) if (TONES[c.kind].map((i) => (c.root + i) % 12).includes(p % 12) && (best === null || Math.abs(p - midi) < Math.abs(best - midi) || (Math.abs(p - midi) === Math.abs(best - midi) && p !== midi && best === midi))) best = p
  return best
}

/**
 * The harder song as arrangeAudio's analysis ({ notes, chords, bars,
 * words, profiles }), and what's true about it, for tests that script the
 * right answers: { truth: [{ start, midi }] (the lead as sung, seconds),
 * octaveUp: [start] (notes heard an octave up), bleed: [start],
 * held: [{ start, text, syllables }] (words held on one note), barChords:
 * [name per bar of the song, from bar 2 of the arrangement] }.
 * `repeat` sings the verse/chorus pair more times (a longer song); `profiles:
 * false` leaves out the beats' pitch profiles (no scale, no chord check).
 */
export function hardSong({ repeat = 2, profiles = true } = {}) {
  const period = 0.625
  const sections = [{ bars: VERSE, words: true }, { bars: CHORUS, words: true }, { bars: HUM, words: false }]
  for (let r = 1; r < repeat; r += 1) sections.push({ bars: VERSE, words: true }, { bars: CHORUS, words: true })
  sections.push({ bars: CHORUS, words: true })
  const barChords = sections.flatMap((s) => s.bars)
  const intro = 8 // beats of band before the singer
  const truth = []
  const notes = []
  const words = []
  const octaveUp = []
  const bleed = []
  const held = []
  let lyric = 0
  let heldWord = 0
  let pending = [] // syllables of the current word still to sing
  let current = null
  let pitch = 67
  let bar = 0
  const t = (beat) => (intro + beat) * period
  for (const section of sections) {
    section.bars.forEach((name, b) => {
      const c = G_CHORDS[name]
      const rhythm = PHRASE[b % 4]
      const target = CONTOUR[b % CONTOUR.length]
      let at = 0
      rhythm.forEach((beats, k) => {
        const strong = at === 0 || at === 2
        pitch = strong || beats > 1 ? nearestTone(k === 0 ? target : pitch + (pitch < target ? 2 : -2), c) : scaleStep(pitch, pitch < target || (pitch === target && k % 2 === 0))
        if (pitch < 62 || pitch > 76) pitch = nearestTone(69, c)
        const start = t(bar * 4 + at)
        const end = t(bar * 4 + at + beats) - 0.06
        truth.push({ start, midi: pitch, beats })
        if (section.words) {
          if (!pending.length && beats >= 3 && (b % 8 !== 3 || bar < 8)) {
            // A phrase's last note: a word of several syllables, all on this one held note.
            const text = HELD_WORDS[heldWord++ % HELD_WORDS.length]
            current = { text, start, end }
            words.push(current)
            held.push({ start, text, syllables: syllables(text).length })
          } else if (!pending.length) {
            const text = LYRICS[lyric++ % LYRICS.length]
            current = { text, start, end }
            words.push(current)
            pending = syllables(text).slice(1)
          } else pending.shift()
          current.end = end
        }
        notes.push(note(start, end - start, pitch))
        at += beats
      })
      // The phrase's rest: guitar bleed in some, a word with no note in another.
      if (b % 4 === 3) {
        const rest = t(bar * 4 + 3)
        if (b === 3 && section.words) {
          notes.push(note(rest + 0.05, 0.4, 43, 0.35))
          bleed.push(rest + 0.05)
        } else if (b === 7 && section.bars === CHORUS) words.push({ text: 'yeah', start: rest + 0.1, end: rest + 0.4 })
      }
      bar += 1
    })
  }
  // Notes heard an octave up: a passing note in a few bars.
  for (const i of [9, 70, 130]) {
    if (i < notes.length && notes[i].pitchMidi > 50) {
      octaveUp.push(notes[i].startTimeSeconds)
      notes[i] = { ...notes[i], pitchMidi: notes[i].pitchMidi + 12 }
    }
  }
  // What the lead line throws away: an overtone under a held note, and a blip.
  const heldNotes = notes.filter((n) => n.durationSeconds > 1.5)
  for (const n of heldNotes.slice(0, 6)) notes.push(note(n.startTimeSeconds + 0.02, n.durationSeconds - 0.1, n.pitchMidi + 12, 0.3))
  notes.push(note(t(13.25), 0.05, 80, 0.4))
  notes.push(note(t(20.1), 0.5, 40, 0.3)) // a bass note under the singer
  notes.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds)

  const totalBeats = intro + bar * 4 + 8
  const beats = Array.from({ length: totalBeats }, (_, i) => i * period)
  const chords = Array.from({ length: totalBeats }, (_, i) => {
    const songBar = Math.floor((i - intro) / 4)
    return G_CHORDS[barChords[songBar] ?? 'G']
  })
  return {
    analysis: { notes, chords, bars: { beats, beatsPerBar: 4, firstDownbeat: 0 }, words, ...(profiles ? { profiles: chords.map(profileOf) } : {}) },
    truth,
    octaveUp,
    bleed,
    held,
    barChords,
  }
}

const sungAt = (part, slot) => part.events.find((e) => e.start <= slot && e.end > slot)?.midi ?? null

/** What every arrangement of twinkle() must be: the whole tune in its part's range, chord tones in range below it, never crossing, mostly on the root, a score with a part per voice. */
export function checkArrangement(result, song, { voicing, melodyPart, tune: expectedTune = TWINKLE_NOTES }) {
  const { voices } = VOICINGS[voicing]
  expect(result.parts.map((p) => p.name)).toEqual(voices.map((v) => v.name))
  expect(result.melodyPart).toBe(melodyPart)

  // The tune, whole, in its part's range.
  const tune = result.parts[melodyPart].events
  expect(tune).toHaveLength(expectedTune.length)
  for (const e of tune) expect(e.midi).toBeGreaterThanOrEqual(voices[melodyPart].low - 2)
  expect(tune.map((e) => e.midi - result.shift)).toEqual(expectedTune)

  const perBar = 16
  const bassOnRoot = []
  for (let slot = 0; slot < result.measures * perBar; slot += 2) {
    const sung = result.parts.map((p) => sungAt(p, slot))
    if (sung.every((p) => p === null)) continue
    const chordNow = song.chords[Math.floor(slot / 4)] // bar 1 is a bar before the tune
    expect(chordNow).toBeTruthy()
    const tones = TONES[chordNow.kind].map((i) => (chordNow.root + i + result.shift + 120) % 12)
    result.parts.forEach((part, v) => {
      const p = sung[v]
      if (p === null) return
      expect(p).toBeGreaterThanOrEqual(voices[v].low - (v === melodyPart ? 3 : 0))
      expect(p).toBeLessThanOrEqual(voices[v].high + (v === melodyPart ? 3 : 0))
      if (v !== melodyPart) expect(tones, `${part.name} at ${slot}`).toContain(p % 12)
    })
    // Top to bottom, never crossing.
    const heard = sung.filter((p) => p !== null)
    for (let i = 1; i < heard.length; i += 1) expect(heard[i], `slot ${slot}`).toBeLessThan(heard[i - 1])
    if (sung.at(-1) !== null) bassOnRoot.push(sung.at(-1) % 12 === tones[0])
  }
  // Mostly on the root; an inversion where the third would otherwise be missing.
  expect(bassOnRoot.filter(Boolean).length / bassOnRoot.length).toBeGreaterThanOrEqual(0.7)

  // A score the Vocal tab can open, a part per voice.
  expect(listParts(result.musicXml).map((p) => p.name)).toEqual(voices.map((v) => v.name))
  expect(result.musicXml).toContain('<sign>F</sign><line>4</line>')
  expect(result.musicXml).toContain('<harmony>')
}
