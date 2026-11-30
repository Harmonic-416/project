import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { lookupAlign } from './align.js'
import { parseChord, readSheet } from './sheet.js'
import { lyricMetrics, lyricWords } from '../lib/metrics.js'

/**
 * Checks of the lookup adapter's pieces (node --import ./register.js
 * bench/lookup/selftest.js): chord names, a chord's `at` landing on the
 * right syllable, verses without chords borrowing verse 1's, and the
 * aligner on the development fixture (Amazing Grace in G, written from the
 * public-domain hymn, against the saved baseline front end of the
 * bench's C-major rendering) finding the shift and placing the words.
 * Also the lyric-placement metric on a hand-made case.
 */

assert.deepEqual(parseChord('F#m7'), { root: 6, kind: 'm7' })
assert.deepEqual(parseChord('D/F#'), { root: 2, kind: 'major' })
assert.deepEqual(parseChord('D#m7-5'), { root: 3, kind: 'dim' })
assert.deepEqual(parseChord('Cadd9'), { root: 0, kind: 'major' })
assert.deepEqual(parseChord('A13'), { root: 9, kind: '7' })
assert.equal(parseChord('N'), null)

const fixture = JSON.parse(readFileSync(new URL('fixtures/amazing_grace.json', import.meta.url), 'utf8'))
const sheet = readSheet(fixture)
assert.equal(sheet.source, 'plain')
assert.equal(sheet.lines.length, 12)
// "A[G]mazing [G7]grace": G over "ma" (syllable 1), G7 over "grace" (syllable 3).
assert.deepEqual(sheet.lines[0].chords.slice(0, 2).map((c) => [c.root, c.kind, c.syl]), [[7, 'major', 1], [7, '7', 3]])
// Verse 2 has no chart: it borrows verse 1's line by line.
assert.ok(sheet.lines[4].borrowed)
assert.deepEqual(sheet.lines[4].chords.map((c) => c.root), sheet.lines[0].chords.map((c) => c.root))
assert.ok(sheet.lines[4].stanzaStart && !sheet.lines[5].stanzaStart)

const analysis = JSON.parse(readFileSync(new URL('../results/baseline/analysis/amazing_grace.json', import.meta.url), 'utf8'))
const r = lookupAlign(analysis, sheet)
assert.equal(r.info.shift, 5, 'G → C')
assert.equal(r.info.chords, 'lookup')
assert.equal(r.info.words, 'lookup')
assert.equal(r.chords.length, analysis.bars.beats.length)
assert.ok(r.words.length > 30)
assert.equal(r.words[0].text, 'Amazing')
assert.deepEqual(r.words[0].syllables.map((s) => s.text), ['A', 'ma', 'zing'])
// Missing lookup data: everything falls back.
const none = lookupAlign(analysis, null)
assert.equal(none.chords, null)
assert.equal(none.info.chords, 'fallback')

// Lyric placement: syllables and words within ±150 ms.
const truth = [
  { start: 1, text: 'A', syllabic: 'begin', pass: 0 },
  { start: 2, text: 'ma', syllabic: 'middle', pass: 0 },
  { start: 3, text: 'zing', syllabic: 'end', pass: 0 },
  { start: 4, text: 'grace', syllabic: 'single', pass: 0 },
]
assert.deepEqual(lyricWords(truth).map((w) => w.text), ['amazing', 'grace'])
const est = [
  { start: 1.1, lyric: 'A', syllabic: 'begin' },
  { start: 2.05, lyric: 'ma', syllabic: 'middle' },
  { start: 3.3, lyric: 'zing', syllabic: 'end' }, // 300 ms late: this syllable misses; the word still counts (timed by its first syllable)
  { start: 4, lyric: 'Grace,', syllabic: 'single' },
]
const m = lyricMetrics(truth, est)
assert.equal(m.syllable, 0.75)
assert.equal(m.word, 1)
console.log('lookup selftest ok')
