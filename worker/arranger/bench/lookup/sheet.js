import { syllables } from '../../../../app/src/tabs/vocal/arrange/lyrics.js'

/**
 * A looked-up song (bench/lookup-data/<id>.json: published lyrics and a
 * chord sheet, chords over lyric lines) → the sequence the aligner walks:
 * lyric lines in order, each with its words split into sung syllables
 * (lyrics.js's `syllables`, the same split the arranger's placeLyrics
 * makes) and the chords that sit on them.
 *
 *   input:  { lyrics: { synced: [{ time, text }], plain: [line] },
 *             chords: { key, capo, lines: [{ section, text, chords: [{ chord, at }] }], progression } }
 *           `at`: the character in the line the chord sits over.
 *   output: { lines: [{ text, section, stanza, stanzaStart, time,
 *                       words: [{ text, syl: [first, count] }],
 *                       syl: [{ text, word }],
 *                       chords: [{ root, kind, name, syl }] }],
 *             syllables (total), capo, key, source: 'plain' | 'synced' | 'sheet' }
 *           `syl` on a chord: the syllable of the line it starts on.
 *
 * Lyric lines that have no chord line of their own (verse 2 of a sheet
 * that only charts verse 1) take the chords of the charted line at the
 * same place in a stanza of the same kind, moved to the same share of
 * the line's syllables. Pure.
 */

const ROOTS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/**
 * A chord name as sheets write it → { root, kind } with the app's kinds
 * (major, minor, 7, maj7, m7, sus2, sus4, dim, aug, 5), or null. Slash
 * basses are dropped, extensions the arranger has no kind for reduce to
 * their triad or seventh (C6 → C, Cadd9 → C, Em9 → Em7, G13 → G7).
 */
export function parseChord(name) {
  const text = String(name ?? '').trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\/.*$/, '').replace(/[()]/g, '')
  const m = text.match(/^([A-G])([#b]?)(.*)$/)
  if (!m) return null
  const root = (ROOTS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
  const rest = m[3].trim()
  const kind = (() => {
    if (/^(maj7|M7|Δ7?|maj9|maj13|M9)/.test(rest)) return 'maj7'
    if (/^(m7b5|m7-5|ø)/.test(rest)) return 'dim'
    if (/^(dim|°|o)/.test(rest)) return 'dim'
    if (/^(aug|\+)/.test(rest)) return 'aug'
    if (/^(m|min|mi|-)(?!aj)/.test(rest)) return /^(m|min|mi|-)(7|9|11|13)/.test(rest) ? 'm7' : 'minor'
    if (/^sus2/.test(rest)) return 'sus2'
    if (/^sus/.test(rest)) return 'sus4'
    if (/^5$/.test(rest)) return '5'
    if (/^(7|9|11|13)/.test(rest)) return '7'
    return 'major' // '', 'maj', 'M', '6', 'add9', '2' …
  })()
  return { root, kind }
}

/** A sung word: letters, digits and apostrophes, punctuation around it dropped. */
export const cleanWord = (raw) => raw.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '').replace(/^'+(?=\P{L})/u, '')
export const norm = (text) => String(text ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]/gu, '')

const SECTION_LINE = /^\s*[[(].*[\])]\s*$/

/** A line of text → words with their character spans and syllables. */
function splitLine(text) {
  const words = []
  const syl = []
  for (const m of text.matchAll(/\S+/g)) {
    const word = cleanWord(m[0])
    if (!norm(word)) continue
    const parts = syllables(word)
    const offset = m.index + m[0].indexOf(word.charAt(0))
    words.push({ text: word, from: offset, to: offset + word.length, syl: [syl.length, parts.length] })
    // syllables() cuts the word into consecutive pieces: each one's characters in the line.
    let at = offset
    parts.forEach((p) => {
      syl.push({ text: p, word: words.length - 1, from: at, to: at + p.length })
      at += p.length
    })
  }
  return { words, syl }
}

/** The syllable a character of the line falls in (the next word's first when it is between words; the last syllable past the end). */
function syllableAt(syl, at) {
  const k = syl.findIndex((s) => at < s.to)
  return k >= 0 ? k : Math.max(0, syl.length - 1)
}

const likeness = (a, b) => {
  if (a === b) return 1
  if (!a || !b) return 0
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const up = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = up
    }
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length)
}

const kindOf = (section) => String(section ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/\d+$/, '') || 'verse'

/** Lines of text (blank lines and [Section] lines mark stanzas) → [{ text, section, stanza }]. */
function stanzas(texts) {
  const out = []
  let stanza = 0
  let section = null
  let open = false
  for (const raw of texts) {
    const text = String(raw ?? '').trim()
    if (!text) {
      if (open) stanza += 1
      open = false
      continue
    }
    if (SECTION_LINE.test(text)) {
      if (open) stanza += 1
      open = false
      section = text.replace(/[[\]()]/g, '').trim()
      continue
    }
    out.push({ text, section, stanza })
    open = true
  }
  return out
}

/**
 * The aligner's sequence for a lookup file (see the header). Returns null
 * when there is nothing to align: no lyric lines and no chords.
 */
export function readSheet(data) {
  const chordLines = (data?.chords?.lines ?? []).map((l) => {
    const text = String(l.text ?? '')
    const { words, syl } = splitLine(text)
    const chords = (l.chords ?? []).map((c) => ({ ...parseChord(c.chord), name: c.chord, at: c.at ?? 0 })).filter((c) => c.root !== undefined && c.root !== null)
    return { text, section: l.section ?? null, words, syl, chords: chords.map((c) => ({ root: c.root, kind: c.kind, name: c.name, syl: syl.length ? syllableAt(syl, c.at) : 0 })) }
  })

  // The lyric lines: the published lyrics when there are any (every verse), else the sheet's own lines.
  let source = 'sheet'
  let texts = null
  if (data?.lyrics?.plain?.length) {
    source = 'plain'
    texts = data.lyrics.plain
  } else if (data?.lyrics?.synced?.length) {
    source = 'synced'
    texts = data.lyrics.synced.map((l) => l.text)
  }
  // Lyrics whose lines are not the sheet's lines (broken differently, another text) can't carry its chords: the sheet's own lines then.
  const chartText = chordLines.filter((l) => l.syl.length)
  const lineMatch = texts && chartText.length ? chartText.filter((c) => texts.some((t) => likeness(norm(t), norm(c.text)) > 0.75)).length / chartText.length : 1
  if (texts && chartText.length && lineMatch < 0.5) {
    source = 'sheet'
    texts = null
  }
  let lines
  if (texts) {
    // Section labels and stanza breaks from the sheet when the plain lyrics have none.
    const times = data?.lyrics?.synced?.length ? data.lyrics.synced : null
    lines = stanzas(texts).map((l, i) => ({ ...l, ...splitLine(l.text), time: source === 'synced' ? times[i]?.time ?? null : null, chords: null }))
    // Lyrics printed with no stanza breaks: stanzas as long as the sheet's first section (hymn and ballad verses are all alike).
    if (lines.length && lines.every((l) => l.stanza === lines[0].stanza)) {
      const first = chartText[0]?.section
      const size = chartText.filter((c) => c.section === first).length
      if (first !== undefined && size >= 2 && lines.length > size) lines.forEach((l, i) => (l.stanza = Math.floor(i / size)))
    }
    if (source === 'plain' && times) {
      // LRCLIB line times as a weak prior: by text, in order.
      let from = 0
      for (const line of lines) {
        const k = times.findIndex((t, j) => j >= from && likeness(norm(t.text), norm(line.text)) > 0.8)
        if (k >= 0) {
          line.time = times[k].time
          from = k + 1
        }
      }
    }
  } else {
    let stanza = 0
    let lastSection = undefined
    lines = []
    for (const l of chordLines) {
      if (l.section !== lastSection && lines.length) stanza += 1
      lastSection = l.section
      lines.push({ text: l.text, section: l.section, stanza, words: l.words, syl: l.syl, time: null, chords: l.chords })
    }
  }

  // Chords for each lyric line: its own chart line by text, else the charted line at its place in a stanza of the same kind.
  if (texts) {
    const charted = chordLines.filter((l) => l.chords.length && l.syl.length)
    let from = 0
    for (const line of lines) {
      const key = norm(line.text)
      let k = charted.findIndex((c, j) => j >= from && likeness(norm(c.text), key) > 0.75)
      if (k < 0) k = charted.findIndex((c) => likeness(norm(c.text), key) > 0.75)
      if (k >= 0) {
        line.chords = charted[k].chords.map((c) => ({ ...c, syl: Math.min(line.syl.length - 1, c.syl) }))
        line.charted = true
        from = k + 1
      }
    }
  }
  // Stanza structure: each line's place in its stanza.
  const byStanza = new Map()
  for (const line of lines) {
    if (!byStanza.has(line.stanza)) byStanza.set(line.stanza, [])
    line.place = byStanza.get(line.stanza).length
    byStanza.get(line.stanza).push(line)
  }
  for (const line of lines) {
    if (line.chords) continue
    // The charted stanza of the same kind (else any charted stanza) with a line at this place.
    const sameKind = (s) => kindOf(s[0].section) === kindOf(line.section)
    const stanzaList = [...byStanza.values()].filter((s) => s.some((l) => l.charted || (source === 'sheet' && l.chords?.length)))
    const pick = stanzaList.find((s) => sameKind(s) && s[line.place]?.chords?.length) ?? stanzaList.find((s) => s[line.place]?.chords?.length) ?? null
    const model = pick?.[line.place]
    if (model) {
      const n = Math.max(1, line.syl.length)
      line.chords = model.chords.map((c) => ({ ...c, syl: Math.min(n - 1, Math.round((c.syl / Math.max(1, model.syl.length)) * n)) }))
      line.borrowed = true
    } else line.chords = []
  }
  // A chart with no lyric lines that match anything: lines of chords alone (an intro) stay as chord-only lines.
  const out = lines.filter((l) => l.syl.length || l.chords.length)
  out.forEach((l, i) => {
    l.stanzaStart = i === 0 || out[i - 1].stanza !== l.stanza
  })
  const total = out.reduce((s, l) => s + l.syl.length, 0)
  const progression = (data?.chords?.progression ?? []).flatMap((c) => String(typeof c === 'string' ? c : c?.chord ?? '').split(/\s+/)).map(parseChord).filter(Boolean)
  if (!out.length && !progression.length) return null
  return { lines: out, syllables: total, capo: Number(data?.chords?.capo) || 0, key: data?.chords?.key ?? null, source, lineMatch: Number(lineMatch.toFixed(3)), progression, charted: chordLines.filter((l) => l.chords.length).length }
}
