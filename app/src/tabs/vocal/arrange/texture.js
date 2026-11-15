import { SLOTS_PER_BEAT } from '../../guitar/song/transcribe/scoreXml.js'
import { BASS_COSTS, bassLine } from './bassLine.js'
import { cell } from './patterns.js'
import { chordParts, intervalClass, lastBefore, parallelCost, soundingAt, voiceUppers } from './uppers.js'

/**
 * The backing of an a cappella arrangement, written the way Sharon's ten
 * steps say (docs/arranger-research.md, Strategy B): the song cut into
 * sections, a texture chosen per section, the bass line first, then the
 * upper parts on rhythm cells of their own, voiced together by a DP with
 * real voice-leading costs.
 *
 *   - sections: the tune's bars in windows of four (eight in 2/4); a window
 *     that repeats an earlier one's chords and tune shares its label (A, B, …);
 *   - plan: the texture per bar — by tempo, pads (< 80 BPM), a "doo"
 *     ostinato over offbeat "jen" (80–110) or "jen" strums (> 110), with
 *     the livelier labels lifted (strums, or "bah/dat" stabs) — verse 1
 *     light (pads over a bass in half notes), block harmony on the words
 *     only in the final chorus, as contrast, and a held chord to end;
 *   - the bass (bassLine.js), then the uppers (uppers.js), then the top
 *     part's ostinato rocking to a neighbouring chord tone where that
 *     makes no parallels or crossings.
 *
 * Pure; unit-tested in app/tests/arrangeTexture.test.js.
 */

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const SAME_SECTION = 0.75 // how alike (chords and tune, by beat) two windows must be to share a label

/**
 * The song's sections: `chords` (one id or null per beat, from bar 0) and
 * `tune` (the pitch class sung at each beat, or null) cut into windows of
 * `windowBars` bars from bar `from` up to bar `to` (exclusive); a window
 * as alike as SAME_SECTION to an earlier stretch of the song (starting on
 * any bar) gets its label. `energy` is
 * the tune's notes per bar plus its register (per bar). Returns [{ start,
 * end (bars), label, energy }].
 */
export function sections(chords, tune, { beatsPerBar, from = 1, to, windowBars = 4, energy = [] }) {
  const sungAt = (beat) => tune[beat] !== null && tune[beat] !== undefined
  const alike = (a, b) => {
    const len = Math.min(a.end - a.start, b.end - b.start) * beatsPerBar
    let chord = 0
    let sung = 0
    let sungSeen = 0
    for (let i = 0; i < len; i += 1) {
      const x = a.start * beatsPerBar + i
      const y = b.start * beatsPerBar + i
      if ((chords[x] ?? null) === (chords[y] ?? null)) chord += 1
      if (sungAt(x) || sungAt(y)) {
        sungSeen += 1
        if (tune[x] === tune[y]) sung += 1
      }
    }
    const full = Math.max(a.end - a.start, b.end - b.start) * beatsPerBar
    const chordShare = chord / len
    const tuneShare = sungSeen ? sung / sungSeen : 1
    // The tune decides: in a three-chord song every stretch has the same chords.
    return chordShare < 0.6 ? 0 : (0.35 * chordShare + 0.65 * tuneShare) * (len / full)
  }
  let labels = 0
  const fresh = () => {
    const i = labels++
    return LETTERS[i % LETTERS.length] + (i >= LETTERS.length ? String(Math.floor(i / LETTERS.length) + 1) : '')
  }
  const barLabel = new Map()
  const out = []
  const stretch = (start) => ({ start, end: Math.min(to, start + windowBars) })
  const bestMatch = (w) => {
    let best = null
    for (let b = from; b + (w.end - w.start) <= w.start; b += 1) {
      const score = alike(w, stretch(b))
      if (score >= SAME_SECTION && (!best || score > best.score)) best = { score, from: b }
    }
    return best
  }
  // Walk the song a window at a time; a window repeating an earlier stretch (at any bar) takes its labels, and a
  // window that doesn't, but would a bar or three later, is cut short there, so a repeat off the grid is still found.
  let start = from
  while (start < to) {
    let w = stretch(start)
    const match = bestMatch(w)
    if (!match) {
      for (let d = 2; d < windowBars && start + d < to; d += 1) {
        if (bestMatch(stretch(start + d))) {
          w = { start, end: start + d }
          break
        }
      }
    }
    const label = match ? barLabel.get(match.from) ?? fresh() : fresh()
    for (let b = w.start; b < w.end; b += 1) barLabel.set(b, label)
    const bars = w.end - w.start
    let e = 0
    for (let b = w.start; b < w.end; b += 1) e += energy[b] ?? 0
    out.push({ start: w.start, end: w.end, label, energy: e / bars })
    start = w.end
  }
  return out
}

const BANDS = {
  slow: { groove: 'pad', lift: 'lilt' },
  mid: { groove: 'ostinato', lift: 'strum' },
  fast: { groove: 'strum', lift: 'stab' },
}

/** The tempo band: pads under 80 BPM, the ostinato to 110, strums above. */
export const band = (bpm) => (bpm < 80 ? 'slow' : bpm <= 110 ? 'mid' : 'fast')

/**
 * The texture of each of `measures` bars: [{ style ('pad' | 'ostinato' |
 * 'strum' | 'stab' | 'homophony' | 'tag'), vowel, light }]. Bars before
 * the first window take its texture; bars after the tune end on a held
 * chord ('tag').
 */
export function plan(windows, { bpm, measures, lastTuneBar }) {
  const { groove, lift } = BANDS[band(bpm)]
  const byLabel = new Map()
  for (const w of windows) byLabel.set(w.label, [...(byLabel.get(w.label) ?? []), w.energy])
  const labelEnergy = new Map([...byLabel].map(([label, es]) => [label, es.reduce((a, b) => a + b, 0) / es.length]))
  const sorted = [...labelEnergy.values()].sort((a, b) => a - b)
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
  const n = windows.length
  // The final chorus: from the last window of two bars or more (the one before it too, in a long song) to the end.
  const finals = new Set()
  if (n >= 3) {
    let last = n - 1
    while (last > 1 && windows[last].end - windows[last].start < 2) last -= 1
    if (n >= 8) last -= 1
    for (let i = last; i < n; i += 1) finals.add(i)
  }
  const styles = windows.map((w, i) => {
    if (finals.has(i)) return { style: 'homophony', vowel: 'ah' }
    if (i === 0 && n >= 3) return { style: 'pad', vowel: 'oo', light: true }
    const lifted = labelEnergy.get(w.label) > median
    const style = lifted ? lift : groove
    return { style, vowel: style === 'pad' ? (lifted ? 'ah' : 'oo') : null }
  })
  const out = []
  for (let b = 0; b < measures; b += 1) {
    if (b > lastTuneBar) out.push({ style: 'tag', vowel: 'ah' })
    else {
      const w = windows.findIndex((x) => b >= x.start && b < x.end)
      out.push(styles[w === -1 ? 0 : w] ?? { style: groove, vowel: 'oo' })
    }
  }
  return out
}

const single = (text) => ({ text, syllabic: 'single' })

/**
 * The backing parts' events for an arrangement: [events per part] (the
 * tune's part null). `melody`: the tune on the grid (with lyrics, maybe);
 * `chordAt(slot)`; `voices` (top first) and `tune` (the tune's part);
 * `solo`: the tune is a soloist; `homophonySegments`: arrange.js's
 * harmonySegments following the tune (the final chorus's block chords).
 */
export function textureBacking({ melody, chordAt, measures, beatsPerBar, bpm, voices, tune, solo = false, homophonySegments = [] }) {
  const perBar = beatsPerBar * SLOTS_PER_BEAT
  const total = measures * perBar
  const lastTuneBar = Math.floor((melody.at(-1).end - 1) / perBar)
  const beats = measures * beatsPerBar
  const chordIds = Array.from({ length: beats }, (_, b) => chordAt(b * SLOTS_PER_BEAT)?.id ?? null)
  const sungPc = Array.from({ length: beats }, (_, b) => {
    const p = soundingAt(melody, b * SLOTS_PER_BEAT)
    return p === null ? null : p % 12
  })
  const energy = Array.from({ length: measures }, (_, bar) => {
    const notes = melody.filter((e) => e.start >= bar * perBar && e.start < (bar + 1) * perBar)
    return notes.length ? notes.length + notes.reduce((s, e) => s + e.midi, 0) / notes.length / 12 : 0
  })
  const windows = sections(chordIds, sungPc, { beatsPerBar, from: 1, to: lastTuneBar + 1, windowBars: beatsPerBar <= 2 ? 8 : 4, energy })
  const bars = plan(windows, { bpm, measures, lastTuneBar })

  const bassPart = voices.length - 1
  const upperParts = voices.map((_, v) => v).filter((v) => v !== tune && v !== bassPart)
  const above = upperParts.filter((v) => v < tune).length
  const styleAt = (slot) => bars[Math.floor(slot / perBar)]
  // The final chorus's block chords, cut where the homophony starts and ends.
  const inHomophony = (slot) => styleAt(slot)?.style === 'homophony'
  const homophony = homophonySegments
    .flatMap((s) => {
      const pieces = []
      let start = s.start
      for (let slot = s.start + 1; slot < s.end; slot += 1) {
        if (inHomophony(slot) === inHomophony(slot - 1)) continue
        pieces.push({ ...s, start, end: slot })
        start = slot
      }
      pieces.push({ ...s, start })
      return pieces
    })
    .filter((s) => s.chord && inHomophony(s.start))
  const lyricAt = new Map(melody.filter((e) => e.lyric).map((e) => [e.start, e.lyric]))
  // The words where the tune has them; else "ah", re-sung as "dah" on the shorter chords.
  const homophonyLyric = (s, i) => lyricAt.get(s.start) ?? single(i > 0 && homophony[i - 1].end === s.start && s.end - s.start < 2 * SLOTS_PER_BEAT ? 'dah' : 'ah')

  // Where the chord changes (and the bars start): no note of the backing is held across one.
  const cuts = new Set()
  for (let b = 0; b < beats; b += 1) if (b % beatsPerBar === 0 || chordIds[b] !== chordIds[b - 1]) cuts.add(b * SLOTS_PER_BEAT)
  const nextCut = (slot) => {
    let s = slot + 1
    while (s < total && !cuts.has(s)) s += 1
    return s
  }

  /** A part's pattern notes in bar `bar` ([on, dur, syllable, flag], cell-relative) laid out in the score. */
  const layout = (bar, pick) => {
    const { style } = bars[bar]
    const c = cell(style, beatsPerBar, upperParts.length)
    const barsPerCell = Math.max(1, c.beats / beatsPerBar)
    const offset = (bar % barsPerCell) * perBar
    return pick(c)
      .filter(([on]) => on >= offset && on < offset + perBar)
      .map(([on, dur, syllable, flag]) => ({ start: bar * perBar + on - offset, end: bar * perBar + on - offset + dur, syllable, flag }))
  }
  const vowelled = (note, bar) => (note.syllable === 'oo' && bars[bar].vowel ? { ...note, syllable: bars[bar].vowel } : note)

  // ── The bass: its slots, then its line.
  const bassSlots = []
  for (let bar = 0; bar < measures; bar += 1) {
    const { style } = bars[bar]
    if (style === 'homophony') continue
    if (style === 'tag') {
      bassSlots.push({ start: bar * perBar, end: (bar + 1) * perBar, syllable: 'ah' })
      continue
    }
    for (const n of layout(bar, (c) => c.bass)) bassSlots.push(vowelled(n, bar))
  }
  for (const [i, s] of homophony.entries()) bassSlots.push({ start: s.start, end: s.end, syllable: homophonyLyric(s, i).text, lyric: homophonyLyric(s, i) })
  const splitAtCuts = (notes) =>
    notes
      .sort((a, b) => a.start - b.start)
      .flatMap((n) => {
        const pieces = []
        let start = n.start
        while (start < n.end) {
          const end = Math.min(n.end, nextCut(start), total)
          pieces.push({ ...n, start, end })
          start = end
        }
        return pieces
      })
      .filter((n) => n.end > n.start && chordAt(n.start))
  const slots = splitAtCuts(bassSlots)
  const lowestUpper = upperParts.length ? voices[upperParts.at(-1)] : null
  const bass =
    bassPart === tune
      ? []
      : bassLine(slots, {
          chordAt,
          perBar,
          tune: melody,
          low: voices[bassPart].low,
          high: voices[bassPart].high,
          nextLow: lowestUpper ? lowestUpper.low + 3 : null,
          ceiling: lowestUpper ? lowestUpper.low + 7 : null,
          // Room under the tune for the upper parts that sing below it: under its median for a soloist, under its lowest note for a choir part.
          room: solo ? 3 + 3 * upperParts.length : 1 + 3 * (upperParts.length - above) + (upperParts.length > above ? 3 : 0),
          lowest: !solo,
          // Alone under the tune (TB), the bass is the harmony: roots, the fifth sparingly, no inversions.
          ...(upperParts.length ? {} : { fifthCost: 2, costs: { ...BASS_COSTS, weakOtherTone: 5, steppedInversion: BASS_COSTS.downbeatNonRoot } }),
        }).map((e, i) => (slots[i].lyric ? { ...e, lyric: slots[i].lyric } : e))

  // ── The uppers: spans of one chord (at most a bar, or a block chord of the final chorus), their notes, their voicings.
  const spanStarts = new Set([...cuts])
  for (const s of homophony) spanStarts.add(s.start)
  // A choir part under (or over) the tune keeps out of its way note by note, as block harmony does: the voicing may change where the tune moves on an eighth.
  if (!solo) for (const e of melody) if (e.start % (SLOTS_PER_BEAT / 2) === 0) spanStarts.add(e.start)
  const ordered = [...spanStarts].filter((s) => s < total).sort((a, b) => a - b)
  const spans = ordered.map((start, i) => ({ start, end: ordered[i + 1] ?? total, chord: chordAt(start), notes: upperParts.map(() => []) }))
  const spanOf = (slot) => {
    let lo = 0
    let hi = spans.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (spans[mid].start <= slot) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  // A note held across a span's end goes on in the next span (merged back when the pitch stays).
  const place = (k, note) => {
    let s = spanOf(note.start)
    let start = note.start
    while (start < note.end && s < spans.length) {
      const end = Math.min(note.end, spans[s].end)
      spans[s].notes[k].push(start === note.start ? { ...note, end } : { ...note, start, end, flag: 'hold', cont: true })
      start = end
      s += 1
    }
  }
  for (let bar = 0; bar < measures; bar += 1) {
    const { style } = bars[bar]
    if (style === 'homophony') continue
    upperParts.forEach((_, k) => {
      const notes = style === 'tag' ? [{ start: bar * perBar, end: (bar + 1) * perBar, syllable: 'ah', flag: 'hold' }] : layout(bar, (c) => c.uppers[k]).map((n) => vowelled(n, bar))
      for (const n of notes) place(k, n)
    })
  }
  homophony.forEach((h, i) => {
    upperParts.forEach((_, k) => place(k, { start: h.start, end: h.end, lyric: homophonyLyric(h, i) }))
  })
  const upperVoices = upperParts.map((v) => voices[v])
  const voiced = voiceUppers(spans, upperVoices, { tune: melody, bass }, { solo, above })

  // ── The notes: each part's pattern notes on its pitch, the ostinato's rocking notes on a neighbouring chord tone.
  const events = upperParts.map(() => [])
  spans.forEach((span, s) => {
    const pitches = voiced[s]
    if (!pitches || !span.chord) return
    upperParts.forEach((_, k) => {
      for (const n of span.notes[k]) {
        if (n.end <= n.start) continue
        let midi = pitches[k]
        if (n.flag === 'alt') midi = rock(n, k, pitches, span.chord, { voices: upperVoices, melody, bass, solo, above })
        events[k].push({ start: n.start, end: n.end, midi, lyric: n.lyric ?? single(n.syllable), hold: n.flag === 'hold', cont: Boolean(n.cont) })
      }
    })
  })
  const merged = events.map((list) => {
    const out = []
    for (const e of list) {
      const last = out.at(-1)
      const joins = last && last.end === e.start && last.midi === e.midi && (e.cont || (last.hold && e.hold && last.lyric?.text === e.lyric?.text))
      if (joins) last.end = e.end
      else out.push({ ...e })
    }
    return out.map(({ start, end, midi, lyric }) => (lyric ? { start, end, midi, lyric } : { start, end, midi }))
  })

  const parts = voices.map(() => null)
  upperParts.forEach((v, k) => {
    parts[v] = merged[k]
  })
  if (bassPart !== tune) parts[bassPart] = bass
  return { parts, sections: windows, plan: bars }
}

/**
 * The pitch for an ostinato's rocking note (`note` in upper part `k`, whose
 * pitch in the span is pitches[k]): the chord tone just below it or just
 * above (or, from a major chord's fifth, the sixth), whichever crosses
 * nothing, rubs least with the tune and the other parts and makes no
 * parallels with the bass or the tune going there and coming back — or
 * the same pitch if neither will do.
 */
function rock(note, k, pitches, chord, { voices, melody, bass, solo, above }) {
  const { tones, root, fifth } = chordParts(chord)
  const home = pitches[k]
  const options = [home]
  for (let p = home - 1; p >= home - 5; p -= 1) {
    if (tones.includes(((p % 12) + 12) % 12)) {
      options.push(p)
      break
    }
  }
  for (let p = home + 1; p <= home + 5; p += 1) {
    if (tones.includes(((p % 12) + 12) % 12)) {
      options.push(p)
      break
    }
  }
  // A major chord's fifth rocks up to the sixth and back, as a boogie riff does.
  if (chord.kind === 'major' && home % 12 === fifth) options.push(home + 2)
  const sixth = (root + 9) % 12
  const lead = soundingAt(melody, note.start)
  const bassNow = soundingAt(bass, note.start)
  const cost = (p) => {
    if (p < voices[k].low || p > voices[k].high) return Infinity
    if (k > 0 && p >= pitches[k - 1]) return Infinity
    if (k + 1 < pitches.length && p <= pitches[k + 1]) return Infinity
    if (bassNow !== null && p <= bassNow) return Infinity
    if (lead !== null && (solo || k >= above ? p >= lead : p <= lead)) return Infinity
    let c = p === home ? 1.5 : p % 12 === sixth && !tones.includes(sixth) ? 0.5 : 0 // rocking is the point; a chord tone is best
    const rubs = (q) => [1, 11].includes(intervalClass(p, q))
    for (const t of melody) {
      if (t.end <= note.start || t.start >= note.end) continue
      if (rubs(t.midi)) c += 4
    }
    if (pitches.some((q, j) => j !== k && rubs(q))) c += 4
    if (bassNow !== null && rubs(bassNow)) c += 4
    // Going there (at the note's start) and coming back (at its end), with the bass and the tune moving too.
    const around = (slot, from, to) => parallelCost([[from, to], [lastBefore(bass, slot, slot - 4), soundingAt(bass, slot)], [lastBefore(melody, slot, slot - 4), soundingAt(melody, slot)]])
    c += around(note.start, home, p) + around(note.end, p, home)
    return c
  }
  return options.reduce((best, p) => (cost(p) < cost(best) ? p : best), home)
}
