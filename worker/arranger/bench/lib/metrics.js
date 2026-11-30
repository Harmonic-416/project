/**
 * The bench's metrics. Truth-based ones follow mir_eval's definitions
 * (melody: Salamon et al.; transcription: COnP/COnPOff; chords: WCSR with
 * the root / majmin reductions; key: MIREX weighted score; beats:
 * F-measure at ±70 ms), reimplemented in JS so the bench needs no Python.
 * Score-based ones read the arrangement's MusicXML.
 */
import { INTERVALS, majmin, tones } from './chords.js'

const HOP = 0.01 // seconds per frame for frame-based metrics

const round = (x, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null)
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

// ── Melody ───────────────────────────────────────────────────────────────

/** Notes (seconds, one at a time; the later-starting wins an overlap) → per-frame MIDI pitch or 0. */
function frames(notes, n) {
  const out = new Float64Array(n)
  for (const note of [...notes].sort((a, b) => a.start - b.start)) {
    for (let i = Math.max(0, Math.round(note.start / HOP)); i < Math.min(n, Math.round(note.end / HOP)); i += 1) out[i] = note.midi
  }
  return out
}

/** Maximum bipartite matching (Kuhn) of `a` × `b` under `ok(i, j)`: the number of pairs. */
function matchCount(a, b, ok) {
  const adj = a.map((x, i) => b.map((_, j) => j).filter((j) => ok(i, j)))
  const owner = new Array(b.length).fill(-1)
  const tryAssign = (i, seen) => {
    for (const j of adj[i]) {
      if (seen[j]) continue
      seen[j] = true
      if (owner[j] < 0 || tryAssign(owner[j], seen)) {
        owner[j] = i
        return true
      }
    }
    return false
  }
  let count = 0
  for (let i = 0; i < a.length; i += 1) if (tryAssign(i, new Uint8Array(b.length))) count += 1
  return count
}

function noteF1(ref, est, { onset = 0.05, offset = false, chroma = false } = {}) {
  const sameP = (p, q) => (chroma ? ((p - q) % 12 + 12) % 12 === 0 : Math.abs(p - q) < 0.5)
  const ok = (i, j) => {
    const r = ref[i]
    const e = est[j]
    if (Math.abs(r.start - e.start) > onset || !sameP(r.midi, e.midi)) return false
    if (offset && Math.abs(r.end - e.end) > Math.max(0.05, 0.2 * (r.end - r.start))) return false
    return true
  }
  const m = matchCount(ref, est, ok)
  const p = est.length ? m / est.length : 0
  const r = ref.length ? m / ref.length : 0
  return p + r ? (2 * p * r) / (p + r) : 0
}

/**
 * Melody accuracy of `est` against `ref` (both [{ start, end, midi }] in
 * seconds): frame-based voicing recall / false alarm, raw pitch and raw
 * chroma accuracy and overall accuracy, and note F1 — onset ±50 ms
 * (COnP, mir_eval's default), onset ±150 ms (a sixteenth at ~100 BPM:
 * fairer to a melody written on the beat grid), the same octave-blind,
 * and with offsets (COnPOff).
 */
export function melodyMetrics(ref, est) {
  const end = Math.max(...ref.map((n) => n.end), ...est.map((n) => n.end), 0)
  const n = Math.ceil(end / HOP) + 1
  const r = frames(ref, n)
  const e = frames(est, n)
  let refV = 0
  let refU = 0
  let hitV = 0
  let fa = 0
  let rpa = 0
  let rca = 0
  let oa = 0
  for (let i = 0; i < n; i += 1) {
    if (r[i]) {
      refV += 1
      if (e[i]) hitV += 1
      if (e[i] && Math.abs(e[i] - r[i]) < 0.5) {
        rpa += 1
        oa += 1
      }
      if (e[i] && (((e[i] - r[i]) % 12) + 12) % 12 === 0) rca += 1
    } else {
      refU += 1
      if (e[i]) fa += 1
      else oa += 1
    }
  }
  return {
    voicingRecall: round(hitV / Math.max(1, refV)),
    voicingFalseAlarm: round(fa / Math.max(1, refU)),
    rawPitch: round(rpa / Math.max(1, refV)),
    rawChroma: round(rca / Math.max(1, refV)),
    overall: round(oa / n),
    noteF1: round(noteF1(ref, est, { onset: 0.05 })),
    noteF1Loose: round(noteF1(ref, est, { onset: 0.15 })),
    noteF1Chroma: round(noteF1(ref, est, { onset: 0.15, chroma: true })),
    noteF1Offset: round(noteF1(ref, est, { onset: 0.05, offset: true })),
    notes: est.length,
    refNotes: ref.length,
  }
}

// ── Chords ───────────────────────────────────────────────────────────────

const at = (segs, t) => {
  for (const s of segs) if (s.start <= t && t < s.end) return s
  return null
}

/**
 * Chord accuracy over the reference's span (frames of 10 ms): weighted
 * chord symbol recall at the root and majmin levels (a reference outside
 * maj/min is left out of majmin, as in mir_eval), how often a major chord
 * is heard as its relative minor or the other way round, and the
 * segmentation score 1 − max(over, under) by directional Hamming distance.
 * Chords: [{ start, end, root (0…11 or null for N), kind }].
 */
export function chordMetrics(ref, est) {
  const from = Math.min(...ref.map((s) => s.start))
  const to = Math.max(...ref.map((s) => s.end))
  let total = 0
  let root = 0
  let mmTotal = 0
  let mm = 0
  let relTotal = 0
  let rel = 0
  for (let t = from; t < to; t += HOP) {
    const r = at(ref, t)
    const e = at(est, t)
    const rN = !r || r.root === null
    const eN = !e || e.root === null
    total += 1
    if (rN ? eN : !eN && e.root === r.root) root += 1
    const rm = rN ? 'N' : majmin(r)
    if (rm !== null) {
      mmTotal += 1
      const em = eN ? 'N' : majmin(e)
      if (rm === 'N' ? em === 'N' : em === rm && e.root === r.root) mm += 1
      if (rm !== 'N') {
        relTotal += 1
        const relRoot = rm === 'maj' ? (r.root + 9) % 12 : (r.root + 3) % 12
        if (em && em !== 'N' && em !== rm && e.root === relRoot) rel += 1
      }
    }
  }
  const hamming = (a, b) => {
    // Directional Hamming distance: for each segment of a, the part not covered by its best-overlapping segment of b.
    let missed = 0
    for (const s of a) {
      let best = 0
      for (const x of b) best = Math.max(best, Math.min(s.end, x.end, to) - Math.max(s.start, x.start, from))
      missed += Math.max(0, Math.min(s.end, to) - Math.max(s.start, from)) - best
    }
    return missed / (to - from)
  }
  const merge = (segs) => {
    const out = []
    for (const s of segs) {
      const last = out.at(-1)
      if (last && last.root === s.root && last.kind === s.kind && Math.abs(last.end - s.start) < 1e-6) last.end = s.end
      else out.push({ ...s })
    }
    return out
  }
  const clipped = merge(est.filter((s) => s.end > from && s.start < to))
  const over = clipped.length ? hamming(ref, clipped) : 1
  const under = clipped.length ? hamming(clipped, ref) : 1
  return {
    root: round(root / total),
    majmin: round(mm / Math.max(1, mmTotal)),
    relativeConfusion: round(rel / Math.max(1, relTotal)),
    segmentation: round(1 - Math.max(over, under)),
    changesPerMinute: round((clipped.length / ((to - from) / 60)), 2),
  }
}

/** MIREX key score: 1 same, 0.5 a fifth away (either way), 0.3 relative, 0.2 parallel, else 0. */
export function keyScore(ref, est) {
  if (!est) return 0
  if (ref.tonic === est.tonic && ref.minor === est.minor) return 1
  if (ref.minor === est.minor && ((est.tonic - ref.tonic + 12) % 12 === 7 || (est.tonic - ref.tonic + 12) % 12 === 5)) return 0.5
  if (!ref.minor && est.minor && est.tonic === (ref.tonic + 9) % 12) return 0.3
  if (ref.minor && !est.minor && est.tonic === (ref.tonic + 3) % 12) return 0.3
  if (ref.tonic === est.tonic) return 0.2
  return 0
}

/** Beat F-measure at ±70 ms, and the best of it at double / half the estimated rate. */
export function beatMetrics(ref, est, tol = 0.07) {
  const f = (e) => {
    const m = matchCount(ref, e, (i, j) => Math.abs(ref[i] - e[j]) <= tol)
    const p = e.length ? m / e.length : 0
    const r = ref.length ? m / ref.length : 0
    return p + r ? (2 * p * r) / (p + r) : 0
  }
  const doubled = est.flatMap((b, i) => (i + 1 < est.length ? [b, (b + est[i + 1]) / 2] : [b]))
  const halves = [est.filter((_, i) => i % 2 === 0), est.filter((_, i) => i % 2 === 1)]
  const exact = f(est)
  return { beatF: round(exact), beatFAnyLevel: round(Math.max(exact, f(doubled), ...halves.map(f))) }
}

// ── Lyrics ───────────────────────────────────────────────────────────────

const normText = (t) => String(t ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]/gu, '')

/** Syllables in order ({ start, text, syllabic }) → words: { start (first syllable's), text (joined), syllables }. */
export function lyricWords(syllables) {
  const words = []
  let open = null
  for (const s of syllables) {
    const kind = s.syllabic ?? 'single'
    if (!open || kind === 'single' || kind === 'begin') {
      open = { start: s.start, text: '', syllables: 0, ...(s.pass !== undefined ? { pass: s.pass } : {}) }
      words.push(open)
    }
    open.text += normText(s.text)
    open.syllables += 1
    if (kind === 'single' || kind === 'end') open = null
  }
  return words.filter((w) => w.text)
}

/**
 * The truth's sung syllables for a synthetic song made from a score with
 * words: each truth melody note (the score's notes, repeated `repeat`
 * times by build-set.js) with the lyric of the score note it came from.
 * `score`: readMusicXml of the song's source; `truth`: its truth.json;
 * `transpose`: the song's transposition. Returns [{ start, text, syllabic,
 * pass }] (seconds), or null when the score has no words or its notes
 * cannot be matched to the truth's one for one.
 */
export function lyricTruth(score, truth, { transpose = 0 } = {}) {
  const notes = score.parts[0]?.notes ?? []
  if (!notes.some((n) => n.lyric)) return null
  const N = notes.length
  const melody = truth.melody
  if (!N || melody.length % N !== 0) return null
  const same = melody.filter((m, j) => m.midi === notes[j % N].midi + transpose).length
  if (same < 0.95 * melody.length) return null
  return melody.flatMap((m, j) => {
    const n = notes[j % N]
    return n.lyric ? [{ start: m.start, text: n.lyric, syllabic: n.syllabic ?? 'single', pass: Math.floor(j / N) }] : []
  })
}

/**
 * Lyric placement: the share of the truth's syllables whose text (letters
 * and digits, case-blind) is written on a tune note starting within `tol`
 * seconds (±150 ms) of the truth note, and the same for whole words (a
 * truth word counts when the written tune has that word starting within
 * `tol` of its first syllable). `est`: the written tune's notes
 * [{ start, lyric, syllabic }] in recording seconds. Also over the first
 * pass of the song only (`…First`): the synthetic songs repeat one verse,
 * so a lookup that sings verse 2's words on the second pass is right about
 * the song and wrong about the bench's truth.
 */
export function lyricMetrics(truthSyl, est, tol = 0.15) {
  const written = est.filter((n) => n.lyric && normText(n.lyric))
  const hitSyl = (t) => written.some((n) => Math.abs(n.start - t.start) <= tol && normText(n.lyric) === normText(t.text))
  const estWords = lyricWords(written.map((n) => ({ start: n.start, text: n.lyric, syllabic: n.syllabic })))
  const truthWords = lyricWords(truthSyl)
  const hitWord = (t) => estWords.some((w) => Math.abs(w.start - t.start) <= tol && w.text === t.text)
  const share = (list, hit) => (list.length ? round(list.filter(hit).length / list.length) : null)
  const first = (list) => list.filter((x) => x.pass === 0)
  return {
    syllable: share(truthSyl, hitSyl),
    word: share(truthWords, hitWord),
    syllableFirst: share(first(truthSyl), hitSyl),
    wordFirst: share(first(truthWords), hitWord),
    truthSyllables: truthSyl.length,
    truthWords: truthWords.length,
    writtenSyllables: written.length,
  }
}

// ── The arrangement (score) ──────────────────────────────────────────────

/**
 * Comfortable ranges (sounding MIDI) by part name, independent of any
 * arranger's own table: standard choral ranges (e.g. Sharon & Bell, "A
 * Cappella Arranging", ch. on ranges; Kostka & Payne SATB ranges),
 * slightly generous. A lead / solo part gets a wide range.
 */
export const RANGES = [
  [/sopr/i, 60, 79],
  [/alto/i, 55, 74],
  [/tenor\s*1|t1\b/i, 50, 69],
  [/tenor\s*2|t2\b/i, 47, 65],
  [/tenor/i, 48, 69],
  [/bari/i, 43, 64],
  [/bass/i, 38, 60],
  [/solo|lead|melody/i, 45, 79],
]
export const rangeOf = (name) => (RANGES.find(([re]) => re.test(name)) ?? [null, 38, 81]).slice(1)
const isLead = (name) => /solo|lead|melody/i.test(name)

/** Vertical slices: every onset in any part → { t, dur, pitches by part (null when silent) }. */
function slices(parts) {
  const onsets = [...new Set(parts.flatMap((p) => p.notes.map((n) => n.start)))].sort((a, b) => a - b)
  const end = Math.max(...parts.flatMap((p) => p.notes.map((n) => n.end)))
  return onsets.map((t, i) => ({
    t,
    dur: (onsets[i + 1] ?? end) - t,
    pitches: parts.map((p) => p.notes.find((n) => n.start <= t + 1e-9 && n.end > t + 1e-9)?.midi ?? null),
  }))
}

/**
 * Voice leading, spacing, range and rhythm of an arrangement (readMusicXml's
 * result). `melodyPart`: index of the part with the tune (it is exempt from
 * crossing/spacing rules, as a soloist sits where the tune goes, but its
 * range and rhythm are measured). Parts named Solo/Lead are treated alike.
 */
export function scoreMetrics(score, { melodyPart = 0 } = {}) {
  const parts = score.parts
  const lead = (i) => i === melodyPart || isLead(parts[i].name)
  const backing = parts.map((_, i) => i).filter((i) => !lead(i))
  const sl = slices(parts)
  const totalDur = sl.reduce((s, x) => s + x.dur, 0) || 1

  // Range.
  let outBack = 0
  let nBack = 0
  let outLead = 0
  let nLead = 0
  let excess = 0
  parts.forEach((p, i) => {
    const [lo, hi] = rangeOf(p.name)
    for (const n of p.notes) {
      const o = n.midi < lo ? lo - n.midi : n.midi > hi ? n.midi - hi : 0
      if (lead(i)) {
        nLead += 1
        if (o) outLead += 1
      } else {
        nBack += 1
        if (o) outBack += 1
        excess += o
      }
    }
  })

  // Parallels, crossing, spacing, harshness.
  let transitions = 0
  let parallels = 0
  let crossDur = 0
  let spaceDur = 0
  let harshDur = 0
  let pairsSeen = 0
  for (let s = 0; s < sl.length; s += 1) {
    const { pitches, dur } = sl[s]
    // Crossing / spacing between neighbouring backing parts (score order, top first).
    let crossed = false
    let spaced = false
    for (let k = 0; k + 1 < backing.length; k += 1) {
      const [a, b] = [pitches[backing[k]], pitches[backing[k + 1]]]
      if (a === null || b === null) continue
      pairsSeen += 1
      if (b > a) crossed = true
      const room = k + 2 === backing.length ? 19 : 12
      if (a - b > room) spaced = true
    }
    if (crossed) crossDur += dur
    if (spaced) spaceDur += dur
    const sounding = pitches.filter((p) => p !== null)
    let harsh = false
    for (let a = 0; a < sounding.length; a += 1) for (let b = a + 1; b < sounding.length; b += 1) {
      const ic = Math.abs(sounding[a] - sounding[b]) % 12
      if (ic === 1 || ic === 11) harsh = true
    }
    if (harsh) harshDur += dur
    if (s + 1 < sl.length) {
      const next = sl[s + 1].pitches
      transitions += 1
      for (let a = 0; a < parts.length; a += 1) for (let b = a + 1; b < parts.length; b += 1) {
        const [p1, q1, p2, q2] = [pitches[a], pitches[b], next[a], next[b]]
        if ([p1, q1, p2, q2].includes(null)) continue
        const ma = p2 - p1
        const mb = q2 - q1
        if (!ma || !mb || Math.sign(ma) !== Math.sign(mb)) continue
        const i1 = (((p1 - q1) % 12) + 12) % 12
        const i2 = (((p2 - q2) % 12) + 12) % 12
        if (i1 === i2 && (i1 === 0 || i1 === 7)) parallels += 1
      }
    }
  }

  // Melodic motion of backing parts.
  const leaps = []
  for (const i of backing) {
    const ns = parts[i].notes
    for (let k = 1; k < ns.length; k += 1) leaps.push(Math.abs(ns[k].midi - ns[k - 1].midi))
  }

  // Rhythm.
  const shortFrac = (ns) => (ns.length ? ns.filter((n) => n.end - n.start < 0.5 - 1e-6).length / ns.length : null)
  const tune = parts[melodyPart] ?? parts[0]
  const span = tune.notes.length ? [tune.notes[0].start, Math.max(...tune.notes.map((n) => n.end))] : [0, 0]
  const barLen = (score.beats * 4) / score.beatType
  const interiorRests = []
  for (const r of [...tune.rests].sort((a, b) => a.start - b.start)) {
    if (r.start < span[0] - 1e-6 || r.end > span[1] + 1e-6) continue
    const last = interiorRests.at(-1)
    if (last && Math.abs(last.end - r.start) < 1e-6) last.end = r.end
    else interiorRests.push({ ...r })
  }
  // Rest runs inside the tune that a note-level clean-up would have tied over: shorter than a beat.
  const bars = Math.max(1, (span[1] - span[0]) / barLen)
  const backingNotes = backing.reduce((s, i) => s + parts[i].notes.length, 0)

  // Backing notes inside the written chord symbol.
  const harm = [...score.harmonies].sort((a, b) => a.start - b.start)
  let inChord = 0
  let chordTotal = 0
  for (const i of backing) {
    for (const n of parts[i].notes) {
      const h = [...harm].reverse().find((x) => x.start <= n.start + 1e-9)
      if (!h || !INTERVALS[h.kind]) continue
      chordTotal += n.end - n.start
      if (tones(h).includes(n.midi % 12)) inChord += n.end - n.start
    }
  }

  const measureCounts = new Set(parts.map((p) => p.measures))
  return {
    parts: parts.length,
    measures: Math.max(...parts.map((p) => p.measures)),
    validBars: measureCounts.size === 1 && parts.every((p) => p.badMeasures === 0),
    rangeOutBacking: round(outBack / Math.max(1, nBack)),
    rangeOutLead: round(outLead / Math.max(1, nLead)),
    rangeExcessPerNote: round(excess / Math.max(1, nBack)),
    parallelsPer100: round((100 * parallels) / Math.max(1, transitions), 2),
    crossingFrac: round(crossDur / totalDur),
    spacingFrac: round(spaceDur / totalDur),
    harshFrac: round(harshDur / totalDur),
    meanLeapBacking: round(mean(leaps) ?? 0, 2),
    bigLeapFracBacking: round(leaps.length ? leaps.filter((x) => x > 7).length / leaps.length : 0),
    shortNoteFracLead: round(shortFrac(tune.notes)),
    shortNoteFracBacking: round(shortFrac(backing.flatMap((i) => parts[i].notes))),
    restsPerBarLead: round(interiorRests.length / bars, 3),
    shortRestsPerBarLead: round(interiorRests.filter((r) => r.end - r.start < 1 - 1e-6).length / bars, 3),
    notesPerBarBacking: round(backingNotes / Math.max(1, backing.length) / bars, 2),
    backingInChord: chordTotal ? round(inChord / chordTotal) : null,
    chordSymbols: harm.length,
  }
}

export { mean, round }
