import { writeFileSync } from 'node:fs'

/**
 * Writes a lookup fixture (the shape of bench/lookup-data/<id>.json) from a
 * chord sheet in bracket notation ("A[G]mazing [G7]grace"): the chord sits
 * over the character after its bracket. For developing the aligner before
 * real lookup files exist: node bench/lookup/make-fixture.js
 * Fixtures are written from general knowledge of public-domain hymns, not
 * from the bench's truth.
 */

export function fromBrackets(sections) {
  const lines = []
  for (const { section, text } of sections) {
    for (const raw of text.trim().split('\n')) {
      const chords = []
      let clean = ''
      for (const part of raw.trim().split(/(\[[^\]]+\])/)) {
        const m = part.match(/^\[([^\]]+)\]$/)
        if (m) chords.push({ chord: m[1], at: clean.length })
        else clean += part
      }
      lines.push({ section, text: clean, chords })
    }
  }
  return lines
}

const FIXTURES = {
  amazing_grace: {
    key: 'G',
    sections: [
      {
        section: 'Verse 1',
        text: `A[G]mazing [G7]grace, how [C]sweet the [G]sound
That saved a wretch like [D]me
I [G]once was [G7]lost, but [C]now am [G]found
Was [Em]blind, but [D]now I [G]see`,
      },
    ],
    plain: `Amazing grace, how sweet the sound
That saved a wretch like me
I once was lost, but now am found
Was blind, but now I see

'Twas grace that taught my heart to fear
And grace my fears relieved
How precious did that grace appear
The hour I first believed

Through many dangers, toils and snares
I have already come
'Tis grace hath brought me safe thus far
And grace will lead me home`,
  },
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [id, f] of Object.entries(FIXTURES)) {
    const lines = fromBrackets(f.sections)
    const out = {
      id,
      fixture: true,
      found: { lyrics: true, chords: true },
      lyrics: { synced: [], plain: f.plain.split('\n') },
      chords: { key: f.key, capo: 0, lines, progression: [...new Set(lines.flatMap((l) => l.chords.map((c) => c.chord)))] },
    }
    writeFileSync(new URL(`fixtures/${id}.json`, import.meta.url), `${JSON.stringify(out, null, 1)}\n`)
    console.log('wrote', id)
  }
}
