import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { chordMetrics, keyScore, melodyMetrics, scoreMetrics } from './lib/metrics.js'
import { readMusicXml } from './lib/musicxml.js'

/**
 * Sanity checks of the metrics (node bench/selftest.js): truth scored
 * against itself is perfect, known distortions score as expected, and a
 * hand-written score's voice-leading faults are counted.
 */

const truth = JSON.parse(readFileSync(new URL('data/synth/ode_to_joy/truth.json', import.meta.url), 'utf8'))
const self = melodyMetrics(truth.melody, truth.melody)
assert.equal(self.rawPitch, 1)
assert.equal(self.noteF1, 1)
const octave = melodyMetrics(truth.melody, truth.melody.map((n) => ({ ...n, midi: n.midi + 12 })))
assert.equal(octave.rawPitch, 0)
assert.equal(octave.rawChroma, 1)
const late = melodyMetrics(truth.melody, truth.melody.map((n) => ({ ...n, start: n.start + 0.1, end: n.end + 0.1 })))
assert.equal(late.noteF1, 0)
assert.equal(late.noteF1Loose, 1)
assert.equal(chordMetrics(truth.chords, truth.chords).majmin, 1)
const relative = chordMetrics(truth.chords, truth.chords.map((c) => ({ ...c, root: (c.root + 9) % 12, kind: 'min' })))
assert.equal(relative.majmin, 0)
assert.ok(relative.relativeConfusion > 0.99)
assert.equal(keyScore({ tonic: 0, minor: false }, { tonic: 9, minor: true }), 0.3)
assert.equal(keyScore({ tonic: 0, minor: false }, { tonic: 7, minor: false }), 0.5)

// Two chords, four parts: C (C5 G4 E4 C3) → D (D5 A4 F#4 D3): soprano/bass move in parallel octaves and alto/bass in parallel fifths (compound).
const note = (step, octave, alter = 0) => `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch><duration>8</duration><type>half</type></note>`
const part = (id, a, b) => `<part id="${id}"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><harmony><root><root-step>C</root-step></root><kind>major</kind></harmony>${a}${b}</measure></part>`
const xml = `<score-partwise><part-list><score-part id="S"><part-name>Soprano</part-name></score-part><score-part id="A"><part-name>Alto</part-name></score-part><score-part id="T"><part-name>Tenor</part-name></score-part><score-part id="B"><part-name>Bass</part-name></score-part></part-list>${part('S', note('C', 5), note('D', 5))}${part('A', note('G', 4), note('A', 4))}${part('T', note('E', 4), note('F', 4, 1))}${part('B', note('C', 3), note('D', 3))}</score-partwise>`
const s = scoreMetrics(readMusicXml(xml), { melodyPart: 0 })
assert.equal(s.validBars, true)
assert.equal(s.parallelsPer100, 200) // two parallel pairs in one transition
assert.equal(s.crossingFrac, 0)
console.log('metrics self-test ok', { parallelsPer100: s.parallelsPer100, octave, relative })
