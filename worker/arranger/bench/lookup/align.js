import { heardWithTune, leadLine, legato, placeLine, snapToEighths, songChords, songScale, sungByBeat, tidy } from '../../../../app/src/tabs/vocal/arrange/arrange.js'
import { beatClock } from '../../../../app/src/tabs/guitar/song/transcribe/beatWarp.js'
import { chordId } from '../../../../app/src/tabs/guitar/song/transcribe/chords.js'
import { KINDS } from '../../../../app/src/tabs/guitar/practice/chordNames.js'

/**
 * A looked-up chord sheet and lyrics (sheet.js's readSheet) lined up with a
 * recording, from what the arranger's front end already heard (the saved
 * analysis: Basic Pitch's notes, the beats and bars, each beat's pitch
 * profile), so the arranger can be fed the published chords and words in
 * place of the ones it hears:
 *
 *   1. transposition  the sheet's key against the recording's: the shifts
 *                     whose chord tones best match the recording's pitch
 *                     profile and tune, settled by which aligns best (2);
 *   2. chords (pass 1) a left-to-right HMM over the beats whose states are
 *                     the sheet's chords in order (each line's, verse after
 *                     verse), emitting by template fit to each beat's pitch
 *                     profile with the tune added in; it changes chord on
 *                     beats only, most readily at bar lines, may jump from a
 *                     line's end to another line's start (verses sung in
 *                     another order, a repeated chorus) and may leave the
 *                     sheet for a "free" state that keeps the arranger's own
 *                     chords (intro, solo, outro);
 *   3. words          the lyric syllables onto the tune's notes (the notes
 *                     the arranger writes: leadLine → placeLine → tidy →
 *                     snapToEighths → legato) by a monotonic DP: one
 *                     syllable starts on a note, extra notes are a melisma,
 *                     a syllable may go unsung (a missed note), lines start
 *                     after rests and long notes, a line may be followed by
 *                     another line than the next, and a syllable with a
 *                     chord over it wants its note near where pass 1 put
 *                     that chord;
 *   4. chords (pass 2, off by default) the HMM again over the lines in the
 *                     order step 3 sang them, each chord drawn to the beat
 *                     of the note its syllable landed on, across the beats
 *                     those lines span. On the bench it fit the truth worse
 *                     than pass 1 (sung root 0.858 vs 0.886, solo_ttbb): the
 *                     words land on the right note too rarely to time
 *                     chords by, so the chords keep pass 1's beat-level
 *                     timing and the chord-at-word anchors act on the words
 *                     instead (step 3);
 *   5. confidence     how much of the sung span the sheet covers and how
 *                     well its chords fit the beats against the arranger's
 *                     own chords; the words, by how many syllables found a
 *                     note. Below the bars, the audio's chords / no words.
 *
 * Pure. Times in seconds of the recording; beats are indices into
 * analysis.bars.beats.
 */

const KIND = Object.fromEntries(KINDS.map((k) => [k.quality, k]))
const SLOTS = 4 // sixteenths per beat, as arrange.js

// ── The recording ────────────────────────────────────────────────────────

/** Beats → seconds along `beats` (linear between beats, the median period outside): the inverse of beatClock's toBeats. */
export function fromBeats(beats) {
  const { period } = beatClock(beats)
  const last = beats.length - 1
  return (b) => {
    if (beats.length < 2) return b * 0.5
    if (b <= 0) return beats[0] + b * period
    if (b >= last) return beats[last] + (b - last) * period
    const i = Math.floor(b)
    return beats[i] + (b - i) * (beats[i + 1] - beats[i])
  }
}

/**
 * What the arranger will write as the tune, and the clocks around it:
 * { notes: [{ start, end (slots from bar 1), midi, sec, endSec, beat, rest (a rest of a beat or more before it), prevLen (slots) }],
 *   origin (beat of bar 1), toBeats, toSec(slot), period, line (leadLine's) }.
 */
export function readTune(analysis) {
  const line = leadLine(analysis.notes)
  const { bars } = analysis
  const beatsPerBar = bars.beatsPerBar ?? 4
  const firstDownbeat = bars.firstDownbeat ?? 0
  const { toBeats, period } = beatClock(bars.beats)
  const earliest = toBeats(line[0].start)
  const origin = firstDownbeat + (Math.floor((earliest + 0.5 / SLOTS - firstDownbeat) / beatsPerBar) - 1) * beatsPerBar
  const toSlot = (s) => Math.round((toBeats(s) - origin) * SLOTS)
  const beatTime = fromBeats(bars.beats)
  const toSec = (slot) => beatTime(origin + slot / SLOTS)
  const placed = legato(snapToEighths(tidy(placeLine(line, toSlot))))
  const notes = placed.map((e, i) => {
    const prev = placed[i - 1]
    return { ...e, sec: toSec(e.start), endSec: toSec(e.end), beat: origin + e.start / SLOTS, rest: prev ? e.start - prev.end >= SLOTS : true, prevLen: prev ? prev.end - prev.start : 0 }
  })
  return { notes, origin, toBeats, toSec, period, line, beatsPerBar, firstDownbeat }
}

const unit = (v) => {
  const n = Math.hypot(...v)
  return n ? v.map((x) => x / n) : v
}

/** A chord's unit pitch-class template (root weighted, as chords.js's). */
export function template({ root, kind }) {
  const v = new Array(12).fill(0)
  for (const i of KIND[kind]?.intervals ?? [0, 4, 7]) v[(root + i) % 12] = i === 0 ? 1.2 : 1
  return unit(v)
}

const moveChord = (c, by) => ({ ...c, root: (((c.root + by) % 12) + 12) % 12 })
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)

/** Each beat's profile with the tune added in, the arranger's own chords for the song, and how well each beat fits each chord. */
export function readBeats(analysis, tune) {
  const n = analysis.bars.beats.length
  const profiles = analysis.profiles?.length === n ? analysis.profiles : null
  const sung = sungByBeat(tune.line, tune.toBeats, n)
  const heard = profiles ? heardWithTune(profiles, sung) : sung.map((v) => ({ chroma: v ? unit(v) : new Array(12).fill(0), bass: null, energy: v ? 1 : 0 }))
  const audio = profiles
    ? songChords(profiles, songScale(profiles, sung), { beatsPerBar: tune.beatsPerBar, firstDownbeat: tune.firstDownbeat, sung })
    : analysis.chords
  const cache = new Map()
  const fit = (chord, b) => {
    const key = `${chord.root}:${chord.kind}`
    if (!cache.has(key)) cache.set(key, new Float64Array(n).fill(NaN))
    const row = cache.get(key)
    if (Number.isNaN(row[b])) {
      const p = heard[b]
      row[b] = p.energy > 0 ? dot(template(chord), p.chroma) + (p.bass === chord.root ? 0.05 : 0) : 0
    }
    return row[b]
  }
  // The best any chord does on each beat (the "free" state's fit).
  const ALL = []
  for (const kind of ['major', 'minor', '7', 'm7', 'maj7', 'sus4']) for (let root = 0; root < 12; root += 1) ALL.push({ root, kind })
  const best = Float64Array.from({ length: n }, (_, b) => Math.max(...ALL.map((c) => fit(c, b))))
  return { n, heard, audio, fit, best, profiles }
}

// ── 1. Transposition ─────────────────────────────────────────────────────

/** The shifts (semitones, sheet → recording), best first, by how well the sheet's chord tones match the recording's profile and tune. */
export function shiftCandidates(events, beats, tune) {
  const rec = new Array(12).fill(0)
  for (const p of beats.heard) if (p.energy > 0) p.chroma.forEach((c, i) => (rec[i] += c))
  const mel = new Array(12).fill(0)
  for (const e of tune.notes) mel[((e.midi % 12) + 12) % 12] += e.end - e.start
  const r = unit(rec).map((x, i) => x + unit(mel)[i])
  const sheet = new Array(12).fill(0)
  for (const c of events) template(c).forEach((x, i) => (sheet[i] += x))
  const centred = (v) => {
    const m = v.reduce((a, b) => a + b, 0) / 12
    return v.map((x) => x - m)
  }
  const rc = centred(r)
  return Array.from({ length: 12 }, (_, s) => {
    const rotated = sheet.map((_, i) => sheet[(i - s + 12) % 12])
    return { shift: s, score: dot(unit(centred(rotated)), unit(rc)) }
  }).sort((a, b) => b.score - a.score)
}

// ── 2/4. The chord HMM ───────────────────────────────────────────────────

const FREE = 0.3 // per beat off the sheet: the arranger's own chord, at a price
const JUMP_STANZA = 1.0 // a line followed by a stanza's first line other than the next
const JUMP_LINE = 2.0 // … by any other line
const SKIP_CHORD = 1.0 // pass 2: a chord of the sheet that never sounds
const ANCHOR = 0.8 // pass 2: a chord more than a beat from its syllable's note, at most
const UNFINISHED = 1.0 // ending inside a line

/** The cost of changing chord on beat `b`: free at a bar line, a little at the half bar, more elsewhere (the sheet says it changes, not where). */
function changeCost(tune) {
  const bpb = tune.beatsPerBar
  const half = bpb % 2 === 0 ? bpb / 2 : null
  return (b) => {
    const pos = (((b - tune.firstDownbeat) % bpb) + bpb) % bpb
    return pos === 0 ? 0 : pos === half ? 0.1 : 0.35
  }
}

/**
 * Viterbi over beats. `events`: [{ root, kind }] states (or { free: true }:
 * off the sheet); the free state is also index E. `moves(e)`: [[to, cost]] leaving e (to E = free); `start(e)`,
 * `end(e)` costs (Infinity forbids); `entry(e, b)` extra cost of entering
 * e on beat b. Returns { path (state per beat), cost }.
 */
function viterbi(events, beats, tune, { moves, start, end, entry = () => 0 }) {
  const E = events.length
  const N = E + 1
  const { n } = beats
  const change = changeCost(tune)
  const free = (s) => s === E || events[s].free
  const emit = (s, b) => (free(s) ? 1 - beats.best[b] + FREE : 1 - beats.fit(events[s], b))
  const same = (a, b) => !free(a) && !free(b) && events[a].root === events[b].root && events[a].kind === events[b].kind
  const out = Array.from({ length: N }, (_, s) => moves(s))
  let cost = Float64Array.from({ length: N }, (_, s) => start(s) + emit(s, 0))
  const back = new Int32Array(n * N).fill(-1)
  for (let b = 1; b < n; b += 1) {
    const next = new Float64Array(N).fill(Infinity)
    for (let s = 0; s < N; s += 1) {
      if (cost[s] === Infinity) continue
      // Stay.
      if (cost[s] < next[s]) {
        next[s] = cost[s]
        back[b * N + s] = s
      }
      for (const [to, c] of out[s]) {
        const total = cost[s] + c + (same(s, to) ? 0 : change(b)) + entry(to, b)
        if (total < next[to]) {
          next[to] = total
          back[b * N + to] = s
        }
      }
    }
    for (let s = 0; s < N; s += 1) next[s] += emit(s, b)
    cost = next
  }
  let best = 0
  for (let s = 0; s < N; s += 1) if (cost[s] + end(s) < cost[best] + end(best)) best = s
  const total = cost[best] + end(best)
  const path = new Int32Array(n)
  path[n - 1] = best
  for (let b = n - 1; b > 0; b -= 1) path[b - 1] = back[b * N + path[b]]
  return { path, cost: total }
}

/** The sheet's chords in order: [{ root, kind, line, index }], and each line's [first, last] chord. */
export function sheetEvents(sheet) {
  const events = []
  const span = sheet.lines.map((line, l) => {
    const first = events.length
    line.chords.forEach((c, i) => events.push({ root: c.root, kind: c.kind, line: l, index: i, syl: c.syl }))
    return events.length > first ? [first, events.length - 1] : null
  })
  return { events, span }
}

/**
 * Pass 1: the whole sheet against the beats, at `shift`. Lines may follow
 * one another in any order at a cost (jumps go from a line's last chord to
 * another line's first). Returns { path, cost, events (shifted) }.
 */
export function chordPass1(sheet, beats, tune, shift) {
  const { events: raw, span } = sheetEvents(sheet)
  const events = raw.map((e) => moveChord(e, shift))
  const E = events.length
  const lineStarts = span.map((s, l) => (s ? { at: s[0], cost: sheet.lines[l].stanzaStart ? JUMP_STANZA : JUMP_LINE, l } : null)).filter(Boolean)
  const lineEnd = new Set(span.filter(Boolean).map((s) => s[1]))
  const nextLineStart = (e) => lineStarts.find((s) => s.at > e)?.at
  const moves = (s) => {
    if (s === E) return lineStarts.map((t) => [t.at, t.l === 0 ? 0.3 : t.cost])
    const out = []
    if (s + 1 < E) out.push([s + 1, 0])
    if (lineEnd.has(s)) {
      for (const t of lineStarts) if (t.at !== s + 1 && t.at !== nextLineStart(s)) out.push([t.at, t.cost])
      out.push([E, 0.5])
    }
    return out
  }
  const start = (s) => (s === E ? 0 : s === 0 ? 0 : lineStarts.some((t) => t.at === s) ? lineStarts.find((t) => t.at === s).cost : Infinity)
  const end = (s) => (s === E || lineEnd.has(s) ? 0 : UNFINISHED)
  const r = viterbi(events, beats, tune, { moves, start, end })
  return { ...r, events }
}

/**
 * Pass 2: the chords of the lines as the words were sung (`realized`,
 * [{ root, kind, anchor (beat or null), group }] in order; a new `group`
 * per sung line), each chord drawn to its anchor beat, as one chain: a
 * free state (the arranger's own chords) before the first line, between
 * lines and after the last, each optional; a chord may be skipped within
 * its line, and ending early costs a skip per chord left.
 */
export function chordPass2(realized, beats, tune, shift) {
  const chain = []
  realized.forEach((e, i) => {
    if (i === 0 || realized[i - 1].group !== e.group) chain.push({ free: true })
    chain.push({ ...moveChord(e, shift), group: e.group, anchor: e.anchor })
  })
  chain.push({ free: true })
  const C = chain.length
  const chordsAfter = Array.from({ length: C }, (_, s) => chain.slice(s + 1).filter((c) => !c.free).length)
  const moves = (s) => {
    if (s >= C) return [] // the shared free state is not used here
    const out = []
    if (s + 1 < C) out.push([s + 1, 0])
    // Past an optional free state, or over one chord of the same line.
    if (s + 2 < C && chain[s + 1].free) out.push([s + 2, 0])
    if (s + 2 < C && !chain[s + 1].free && !chain[s + 2].free && chain[s + 2].group === chain[s + 1].group) out.push([s + 2, SKIP_CHORD])
    return out
  }
  const entry = (s, b) => {
    const a = chain[s]?.anchor
    if (a === null || a === undefined) return 0
    return ANCHOR * Math.min(1, Math.max(0, (Math.abs(b - a) - 1) / 2))
  }
  const start = (s) => (s === 0 || s === 1 ? 0 : Infinity)
  const end = (s) => (s >= C ? Infinity : SKIP_CHORD * chordsAfter[s])
  const r = viterbi(chain, beats, tune, { moves, start, end, entry })
  return { path: r.path, cost: r.cost, events: chain }
}

// ── 3. Words on notes ────────────────────────────────────────────────────

const MELISMA = 0.45 // a note continuing the syllable before it
const MELISMA_SHORT = 0.2 // … when it is a sixteenth (Basic Pitch splitting a note)
const MELISMA_REST = 0.6 // … across a rest
const MELISMA_SAME = 0.15 // … at the same pitch straight after it (Basic Pitch re-attacking a held note)
const OFFBEAT = [0, 0.25, 0.1, 0.25] // a syllable starting on the beat, a sixteenth after, the eighth, …
const GAP = 0.5 // a note between lines that carries no word (dearer than a melisma: unsung notes are rarer than held syllables)
const LINE_END_HELD = 0.3 // reward: a line's last syllable held two beats or more
const SKIP_SYL = 1.0 // a syllable with no note of its own
const LINE_START = 0.6 // a line starting where nothing ends (no rest, no long note before)
const REST_IN_LINE = 0.8 // a rest of a beat or more inside a line
const SYL_ANCHOR = 0.6 // reward: a chord's syllable within half a beat of where pass 1 heard its chord (fading out by 2.5 beats)
const LRC_PRIOR = 0.3 // reward: a line near its LRCLIB time (once an offset is known), fading out by 4 s
const START_ELSEWHERE = 0.8 // singing starts on a stanza's first line other than the first
const CHORD_AT_SYL = 1.0 // per unit of fit the chord over a syllable falls short of the best chord where that syllable is sung

/** The sheet's syllables, flat: [{ text, line, i (in line), word, lineStart, lineEnd }], and each line's first syllable index. */
export function flatSyllables(sheet) {
  const syl = []
  const first = sheet.lines.map((line, l) => {
    const at = syl.length
    line.syl.forEach((s, i) => syl.push({ text: s.text, line: l, i, word: s.word, lineStart: i === 0, lineEnd: i === line.syl.length - 1 }))
    return line.syl.length ? at : -1
  })
  return { syl, first }
}

/**
 * The syllables onto the notes (see the header). `anchors`: Map syllable
 * index → the beats where its chord was heard (once per time pass 1 sang its line). `lrc`: { offset } to use the
 * LRCLIB line times, or null. `beats` (readBeats') and `shift`: the
 * chord over a syllable is checked against the beat its note starts on
 * (or the next: sheets place chords loosely). Returns { assign (per note: { k, kind:
 * 'start' | 'melisma' | 'gap' }), cost, placed (syllable index → note) }.
 */
export function alignWords(sheet, tune, { anchors = new Map(), lrc = null, beats = null, shift = 0 } = {}) {
  const { syl, first } = flatSyllables(sheet)
  const K = syl.length
  const L = sheet.lines.length
  const notes = tune.notes
  const J = notes.length
  if (!K || !J) return null
  const S = (k) => k
  const M = (k) => K + k
  const G = (l) => 2 * K + l + 1 // l = -1 … L-1
  const N = 2 * K + L + 1
  const lineEndSyl = sheet.lines.map((line, l) => (first[l] >= 0 ? first[l] + line.syl.length - 1 : -1))
  const sylLines = sheet.lines.map((_, l) => l).filter((l) => first[l] >= 0)
  const nextSylLine = (l) => sylLines.find((x) => x > l) ?? null
  const jumpCost = (l) => (sheet.lines[l].stanzaStart ? JUMP_STANZA : JUMP_LINE)
  const boundary = (j) => Math.min(1, (notes[j].rest ? 1 : 0) + (notes[j].prevLen >= 2 * SLOTS ? 0.7 : notes[j].prevLen >= 1.5 * SLOTS ? 0.3 : 0))
  const startCost = (k, j) => {
    const s = syl[k]
    let c = (s.lineStart ? LINE_START * (1 - boundary(j)) : notes[j].rest ? REST_IN_LINE : 0) + OFFBEAT[((notes[j].start % SLOTS) + SLOTS) % SLOTS]
    const a = nearest(anchors.get(k), notes[j].beat)
    // Rewards, not penalties: a syllable with no anchor (its chord never heard in pass 1) must not come out cheaper than one that has one.
    if (a !== undefined) c -= SYL_ANCHOR * (1 - Math.min(1, Math.max(0, (Math.abs(notes[j].beat - a) - 0.5) / 2)))
    if (s.lineEnd && held[j] >= 2 * SLOTS) c -= LINE_END_HELD
    const ch = sylChord.get(k)
    if (ch) c += CHORD_AT_SYL * shortfall(ch, j)
    if (lrc && s.lineStart && sheet.lines[s.line].time !== null && sheet.lines[s.line].time !== undefined) c -= LRC_PRIOR * (1 - Math.min(1, Math.abs(notes[j].sec - (sheet.lines[s.line].time + lrc.offset)) / 4))
    return c
  }
  // How long each note is held: to the next note that is not a re-attack of it (same pitch, no rest).
  const held = new Float64Array(J)
  for (let j = J - 1; j >= 0; j -= 1) {
    const nx = notes[j + 1]
    held[j] = nx && !nx.rest && nx.midi === notes[j].midi ? nx.start - notes[j].start + held[j + 1] : (nx ? Math.min(nx.start, notes[j].end + SLOTS) : notes[j].end) - notes[j].start
  }
  // Anchors are every beat where pass 1 entered the syllable's chord (a line sung twice has two).
  function nearest(list, beat) {
    if (list === undefined) return undefined
    let best = list[0]
    for (const x of list) if (Math.abs(x - beat) < Math.abs(best - beat)) best = x
    return best
  }
  // The chord written over each syllable (shifted to the recording), and how far it falls short of the best chord where a note starts.
  const sylChord = new Map()
  if (beats) sheet.lines.forEach((line, l) => line.chords.forEach((c) => first[l] >= 0 && sylChord.set(first[l] + c.syl, moveChord(c, shift))))
  const shortfall = (c, j) => {
    const b = Math.floor(notes[j].beat + 1e-6)
    let best = Infinity
    for (const x of [b, b + 1]) if (x >= 0 && x < beats.n && beats.heard[x].energy > 0) best = Math.min(best, beats.best[x] - beats.fit(c, x))
    return best === Infinity ? 0 : best
  }
  const mel = (j) => {
    if (notes[j].rest) return MELISMA + MELISMA_REST
    if (notes[j].midi === notes[j - 1].midi) return MELISMA_SAME
    return notes[j].end - notes[j].start < 2 ? MELISMA_SHORT : MELISMA
  }

  let cost = new Float64Array(N).fill(Infinity)
  const back = new Int32Array(J * N).fill(-1)
  // Note 0.
  cost[G(-1)] = GAP
  for (const l of sylLines) {
    const k = first[l]
    const c = (l === sylLines[0] ? 0 : sheet.lines[l].stanzaStart ? START_ELSEWHERE : JUMP_LINE) + startCost(k, 0)
    if (c < cost[S(k)]) cost[S(k)] = c
  }
  for (let j = 1; j < J; j += 1) {
    const next = new Float64Array(N).fill(Infinity)
    const bp = (to, from, c) => {
      if (c < next[to]) {
        next[to] = c
        back[j * N + to] = from
      }
    }
    // The best place to jump from: any line's end (or the gap after it).
    let jumpFrom = -1
    let jumpBest = Infinity
    for (const l of sylLines) {
      const e = lineEndSyl[l]
      for (const s of [S(e), M(e), G(l)]) if (cost[s] < jumpBest) [jumpBest, jumpFrom] = [cost[s], s]
    }
    const g = GAP
    const m = mel(j)
    for (let k = 0; k < K; k += 1) {
      const s = syl[k]
      // Melisma: the syllable goes on.
      bp(M(k), S(k), cost[S(k)] + m)
      bp(M(k), M(k), cost[M(k)] + m)
      // A new syllable starts here.
      const sc = startCost(k, j)
      if (!s.lineStart) {
        for (let skip = 0; skip <= 2; skip += 1) {
          const p = k - 1 - skip
          if (p < 0 || syl[p].line !== s.line) break
          const c = skip * SKIP_SYL + sc
          bp(S(k), S(p), cost[S(p)] + c)
          bp(S(k), M(p), cost[M(p)] + c)
        }
      } else {
        // The line before in order: from its last syllable or the gap after it.
        const prevLine = [...sylLines].reverse().find((x) => x < s.line)
        if (prevLine !== undefined) {
          const e = lineEndSyl[prevLine]
          bp(S(k), S(e), cost[S(e)] + sc)
          bp(S(k), M(e), cost[M(e)] + sc)
          bp(S(k), G(prevLine), cost[G(prevLine)] + sc)
        } else bp(S(k), G(-1), cost[G(-1)] + sc)
        // Singing starting late, on another stanza.
        if (prevLine !== undefined) bp(S(k), G(-1), cost[G(-1)] + (sheet.lines[s.line].stanzaStart ? START_ELSEWHERE : JUMP_LINE) + sc)
        // Any other line before it.
        if (jumpFrom >= 0) bp(S(k), jumpFrom, jumpBest + jumpCost(s.line) + sc)
      }
    }
    // Gaps between lines.
    bp(G(-1), G(-1), cost[G(-1)] + g)
    for (const l of sylLines) {
      const e = lineEndSyl[l]
      bp(G(l), S(e), cost[S(e)] + g)
      bp(G(l), M(e), cost[M(e)] + g)
      bp(G(l), G(l), cost[G(l)] + g)
    }
    cost = next
  }
  // The end: inside a line costs.
  const endCost = (s) => {
    if (s >= 2 * K) return 0
    const k = s < K ? s : s - K
    return syl[k].lineEnd ? 0 : UNFINISHED
  }
  let best = 0
  for (let s = 0; s < N; s += 1) if (cost[s] + endCost(s) < cost[best] + endCost(best)) best = s
  const states = new Int32Array(J)
  states[J - 1] = best
  for (let j = J - 1; j > 0; j -= 1) states[j - 1] = back[j * N + states[j]]
  const assign = Array.from(states, (s) => (s < K ? { k: s, kind: 'start' } : s < 2 * K ? { k: s - K, kind: 'melisma' } : { k: -1, l: s - 2 * K - 1, kind: 'gap' }))
  return { assign, cost: cost[best] + endCost(best), syl, first }
}

/**
 * The sung lines, in order, from an alignment: [{ line, notes: Map(i in
 * line → note index), from, to (note indices) }]; a line sung twice is two
 * entries.
 */
export function sungLines(alignment, sheet) {
  const out = []
  const { assign, syl } = alignment
  assign.forEach((a, j) => {
    if (a.kind === 'gap') return
    const s = syl[a.k]
    let cur = out.at(-1)
    // A new sung line starts at a line's first syllable, or at another line's syllable.
    if (!cur || cur.line !== s.line || (a.kind === 'start' && s.i <= cur.lastI)) {
      cur = { line: s.line, notes: new Map(), from: j, to: j, lastI: -1 }
      out.push(cur)
    }
    if (a.kind === 'start') {
      cur.notes.set(s.i, j)
      cur.lastI = s.i
    }
    cur.to = j
  })
  return out.map(({ lastI, ...r }) => ({ ...r, syllables: sheet.lines[r.line].syl.length }))
}

// ── Putting it together ──────────────────────────────────────────────────

const toTrack = (chord) => (chord ? { root: chord.root, kind: chord.kind, id: chordId(chord.root, chord.kind) } : null)

/** The words, timed, for arrangeSong's placeLyrics: each sung word from its first note to the end of its last. */
export function wordsFrom(sung, sheet, tune, alignment) {
  const words = []
  const { notes } = tune
  for (const s of sung) {
    const line = sheet.lines[s.line]
    // The note after each sung syllable's last note (melisma included), by walking the assignment.
    for (const w of line.words) {
      const [first, count] = w.syl
      const on = []
      for (let i = first; i < first + count; i += 1) if (s.notes.has(i)) on.push(s.notes.get(i))
      if (!on.length) continue
      // The word lasts to the last note of its last sung syllable (its melisma).
      let last = Math.max(...on)
      while (last + 1 < alignment.assign.length && alignment.assign[last + 1].kind === 'melisma' && alignment.syl[alignment.assign[last + 1].k].line === s.line && alignment.syl[alignment.assign[last + 1].k].word === alignment.syl[alignment.assign[last].k].word) last += 1
      // Each sung syllable on its own note (placeLyrics honours `syllables`; without it a melisma inside a word would push the next syllable onto it).
      const syllables = []
      for (let i = first; i < first + count; i += 1) if (s.notes.has(i)) syllables.push({ text: line.syl[i].text, start: notes[s.notes.get(i)].sec })
      words.push({ text: w.text, start: notes[Math.min(...on)].sec, end: notes[last].endSec, syllables })
    }
  }
  return words.sort((a, b) => a.start - b.start)
}

/** A path → the sheet's chord on each beat (shifted), or null where it is off the sheet. */
const onSheet = (r) => Array.from(r.path, (s) => (s === r.events.length || r.events[s].free ? null : r.events[s]))

/** Share of the sung beats (first to last tune note) that keep a sheet chord (`track`: chord or null per beat), and its fit there against the arranger's own chords. */
function judge(track, beats, tune) {
  const from = Math.max(0, Math.floor(tune.notes[0].beat))
  const to = Math.min(beats.n - 1, Math.ceil(tune.notes.at(-1).beat))
  let sung = 0
  let on = 0
  let fitSheet = 0
  let fitAudio = 0
  for (let b = from; b <= to; b += 1) {
    if (beats.heard[b].energy <= 0) continue
    sung += 1
    if (!track[b]) continue
    on += 1
    fitSheet += beats.fit(track[b], b)
    const a = beats.audio[b]
    fitAudio += a ? beats.fit(a, b) : beats.best[b]
  }
  return { coverage: sung ? on / sung : 0, fitRatio: fitAudio ? fitSheet / fitAudio : 0, beats: sung }
}

/** Mean emission cost (1 − fit; off the sheet: the best fit's, plus FREE) of a per-beat track over beats [from, to]. */
function meanCost(track, beats, from, to) {
  let sum = 0
  for (let b = from; b <= to; b += 1) sum += track[b] ? 1 - beats.fit(track[b], b) : 1 - beats.best[b] + FREE
  return sum / Math.max(1, to - from + 1)
}

export const THRESHOLDS = { coverage: 0.6, fitRatio: 0.85, placed: 0.7, noteUse: 0.5 }

/**
 * Everything: the analysis (the saved front end) and a sheet (readSheet's)
 * → { chords (per beat, arrangeSong's format, or null when falling back),
 * words ([{ text, start, end }] or null), info (what happened: shift,
 * coverage, fit, placed share, which parts fell back and why) }.
 * `options.pass2`: time the chords by the words too (step 4; an ablation).
 */
export function lookupAlign(analysis, sheet, options = {}) {
  const t0 = Date.now()
  const info = { chords: 'fallback', words: 'none', reasons: [] }
  if (!sheet) {
    info.reasons.push('no lookup data')
    info.ms = Date.now() - t0
    return { chords: null, words: null, info }
  }
  const tune = readTune(analysis)
  const beats = readBeats(analysis, tune)
  const hasChords = sheet.lines.some((l) => l.chords.length)
  // A progression with no chart: looped, as lines of their own.
  const chordSheet = hasChords
    ? sheet
    : sheet.progression.length
      ? { lines: [{ syl: [], chords: sheet.progression.map((c, i) => ({ ...c, syl: i })), stanzaStart: true }] }
      : null
  const hasWords = sheet.syllables > 0

  // 1–2: the shift and pass 1.
  let pass1 = null
  if (chordSheet) {
    const { events } = sheetEvents(chordSheet)
    const cands = shiftCandidates(events, beats, tune).slice(0, 4)
    for (const c of cands) {
      const r = chordPass1(chordSheet, beats, tune, c.shift)
      if (!pass1 || r.cost < pass1.cost) pass1 = { ...r, shift: c.shift, histogram: c.score }
    }
    info.shift = pass1.shift
    info.shiftCandidates = cands.map((c) => `${c.shift}:${c.score.toFixed(3)}`).join(' ')
    info.pass1 = judge(onSheet(pass1), beats, tune)
  } else info.reasons.push('no chords in the lookup data')

  // 3: the words, with pass 1's chord times as anchors.
  let alignment = null
  let sung = null
  if (hasWords) {
    const anchors = new Map()
    if (pass1 && hasChords) {
      const { events } = sheetEvents(sheet)
      const { first } = flatSyllables(sheet)
      // Every beat where pass 1 entered each sheet chord.
      pass1.path.forEach((s, b) => {
        if (s >= events.length || (b > 0 && pass1.path[b - 1] === s)) return
        const e = events[s]
        if (first[e.line] < 0) return
        const k = first[e.line] + e.syl
        if (!anchors.has(k)) anchors.set(k, [])
        anchors.get(k).push(b)
      })
    }
    const chordCheck = pass1 && hasChords ? { beats, shift: pass1.shift } : {}
    alignment = alignWords(sheet, tune, { anchors, ...chordCheck })
    sung = sungLines(alignment, sheet)
    // LRCLIB times as a weak prior, once the alignment says how far off they are.
    const timed = sung.filter((s) => sheet.lines[s.line].time !== null && sheet.lines[s.line].time !== undefined)
    if (timed.length >= 4) {
      const diffs = timed.map((s) => tune.notes[s.from].sec - sheet.lines[s.line].time).sort((a, b) => a - b)
      const offset = diffs[diffs.length >> 1]
      const spread = diffs.map((d) => Math.abs(d - offset)).sort((a, b) => a - b)[diffs.length >> 1]
      info.lrc = { offset: Number(offset.toFixed(2)), spread: Number(spread.toFixed(2)), lines: timed.length }
      if (spread < 2) {
        alignment = alignWords(sheet, tune, { anchors, lrc: { offset }, ...chordCheck })
        sung = sungLines(alignment, sheet)
        info.lrc.used = true
      }
    }
    const inSung = sung.reduce((s, x) => s + x.syllables, 0)
    const placed = sung.reduce((s, x) => s + x.notes.size, 0)
    const span = sung.length ? sung.at(-1).to - sung[0].from + 1 : 0
    info.lines = sung.length
    info.placed = inSung ? Number((placed / inSung).toFixed(3)) : 0
    info.noteUse = span ? Number((placed / span).toFixed(3)) : 0
    info.order = sung.map((s) => s.line).join(',')
  } else info.reasons.push('no lyrics in the lookup data')
  const wordsOk = hasWords && sung?.length >= 2 && info.placed >= THRESHOLDS.placed && info.noteUse >= THRESHOLDS.noteUse
  if (hasWords && !wordsOk) info.reasons.push(`words: ${sung?.length ?? 0} lines, ${info.placed} placed, ${info.noteUse} of notes used`)

  // 4: pass 2, over the lines as sung — only across the beats those lines span (a bar either side); pass 1 elsewhere.
  let track = pass1 ? onSheet(pass1) : null
  if (pass1 && hasChords && wordsOk && options.pass2) {
    const realized = []
    sung.forEach((s, g) => {
      const line = sheet.lines[s.line]
      for (const c of line.chords) {
        // Anchor: the chord's syllable's note, else the next sung syllable's in the line.
        let anchor = null
        for (let i = c.syl; i < line.syl.length && anchor === null; i += 1) if (s.notes.has(i)) anchor = tune.notes[s.notes.get(i)].beat
        realized.push({ root: c.root, kind: c.kind, anchor, group: g })
      }
    })
    if (realized.length) {
      const pass2 = onSheet(chordPass2(realized, beats, tune, pass1.shift))
      const from = Math.max(0, Math.floor(tune.notes[sung[0].from].beat) - tune.beatsPerBar)
      const to = Math.min(beats.n - 1, Math.ceil(tune.notes[sung.at(-1).to].beat) + tune.beatsPerBar)
      // Pass 2 follows the words; keep it unless it fits the beats clearly worse than pass 1 there.
      const worse = meanCost(pass2, beats, from, to) - meanCost(track, beats, from, to)
      info.pass2 = { from, to, worse: Number(worse.toFixed(3)) }
      if (worse <= 0.08) {
        for (let b = from; b <= to; b += 1) track[b] = pass2[b]
        info.pass2.used = true
      } else info.reasons.push('pass 2 fit worse than pass 1; pass 1 kept')
    }
  }

  let chords = null
  if (track) {
    const j = judge(track, beats, tune)
    Object.assign(info, { coverage: Number(j.coverage.toFixed(3)), fitRatio: Number(j.fitRatio.toFixed(3)) })
    if (j.coverage >= THRESHOLDS.coverage && j.fitRatio >= THRESHOLDS.fitRatio) {
      info.chords = 'lookup'
      chords = track.map((c, b) => toTrack(c ?? beats.audio[b]))
    } else info.reasons.push(`chords: coverage ${j.coverage.toFixed(2)}, fit ${j.fitRatio.toFixed(2)} of the audio's`)
  }
  const words = wordsOk ? wordsFrom(sung, sheet, tune, alignment) : null
  if (words?.length) info.words = 'lookup'
  info.ms = Date.now() - t0
  // The lines as sung, timed (the lyrics-first solo's windows for a recording LRCLIB's times don't fit).
  const sungTimed = sung?.length ? sung.map((x) => ({ line: x.line, text: sheet.lines[x.line].text, start: tune.notes[x.from].sec, end: tune.notes[x.to].endSec })) : null
  // sheet: which beats keep a sheet chord (the others carry the audio's, off the sheet).
  return { chords, words, info, audioChords: beats.audio, sheet: chords ? track.map(Boolean) : null, sung: sungTimed, wordsOk }
}
