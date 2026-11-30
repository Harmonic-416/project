import { syllables } from './lyrics.js'

/**
 * The lyrics-first solo line (ARRANGER_SOLO=lyrics, off by default; see
 * worker/arranger/README.md): when the song's words are known, the solo is built
 * from them instead of from a pitch tracker's notes. The words are timed
 * on the singer (a forced aligner, worker/arranger/lyricsFirst.js), and
 * each syllable becomes a note whose pitch is read off the singer's f0
 * over that syllable:
 *
 *   - one syllable starts each note, so every note has its word;
 *   - its pitch is the stable part of the syllable's f0 (the median of its
 *     voiced frames, scoops at either end left out), snapped into the
 *     song's scale when it lies within 40 cents of the boundary;
 *   - a syllable becomes a melisma only where the pitch moves by a
 *     semitone or more and stays there 150 ms;
 *   - one pitch per note: no chromatic wobble inside a held note.
 *
 * Pure: unit-tested in app/tests/solo.test.js.
 */

const midiOf = (hz) => 69 + 12 * Math.log2(hz / 440)

function median(values) {
  const s = Float64Array.from(values).sort()
  const n = s.length
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

/** Words of a lyric line as sung: [{ text, syllables: [text] }], punctuation off the ends. */
export function lineWords(text) {
  const words = []
  for (const m of String(text ?? '').matchAll(/\S+/g)) {
    const word = m[0].replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
    if (!/[\p{L}\p{N}]/u.test(word)) continue
    words.push({ text: word, syllables: syllables(word) })
  }
  return words
}

/** Frames where the singer sings: f0 voiced and no fainter than `below` dB under the loud end (95th percentile) of the voiced frames. */
export function voicedFrames({ hz, db }, { below = 30 } = {}) {
  const levels = []
  for (let t = 0; t < hz.length; t += 1) if (hz[t] > 0) levels.push(db[t])
  levels.sort((a, b) => a - b)
  const loud = levels.length ? levels[Math.floor(0.95 * (levels.length - 1))] : 0
  return Uint8Array.from(hz, (f, t) => (f > 0 && db[t] >= loud - below ? 1 : 0))
}

/**
 * The offset (s) to add to synced lyric line times (LRCLIB's) so lines
 * start where the singing does: the shift in ±`range` s that best puts
 * voice just after each line's time and less of it just before.
 */
export function lrcOffset(times, voiced, { hop = 0.01, range = 2, step = 0.02 } = {}) {
  const frac = (a, b) => {
    const from = Math.max(0, Math.round(a / hop))
    const to = Math.min(voiced.length, Math.round(b / hop))
    if (to <= from) return 0
    let n = 0
    for (let t = from; t < to; t += 1) n += voiced[t]
    return n / (to - from)
  }
  let best = 0
  let bestScore = -Infinity
  for (let d = -range; d <= range + 1e-9; d += step) {
    let score = 0
    for (const t of times) score += frac(t + d, t + d + 0.8) - frac(t + d - 0.5, t + d)
    // Ties (and near ties) go to the smallest shift: LRCLIB's times are usually right.
    score -= 0.02 * Math.abs(d)
    if (score > bestScore) {
      bestScore = score
      best = d
    }
  }
  return Math.round(best * 100) / 100
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11]

/** The song's major scale (its relative minor shares it) from the sung pitch classes: { tonic, pcs: Set }. */
export function scaleOf(midis) {
  const hist = new Array(12).fill(0)
  for (const m of midis) hist[((Math.round(m) % 12) + 12) % 12] += 1
  let tonic = 0
  let best = -Infinity
  for (let k = 0; k < 12; k += 1) {
    let r = 0
    for (let i = 0; i < 12; i += 1) r += hist[(i + k) % 12] * MAJOR[i]
    if (r > best) {
      best = r
      tonic = k
    }
  }
  return { tonic, pcs: new Set(MAJOR_SCALE.map((i) => (i + tonic) % 12)) }
}

/** `p` (MIDI, fractional) to a note: the nearest one, or its in-scale neighbour when `p` lies within `snap` semitones of the boundary between them. */
export function toScale(p, scale, { snap = 0.4 } = {}) {
  const n = Math.round(p)
  if (!scale || scale.pcs.has(((n % 12) + 12) % 12)) return n
  let best = n
  let dist = Infinity
  for (const c of [n - 1, n + 1]) {
    if (!scale.pcs.has(((c % 12) + 12) % 12)) continue
    const d = Math.abs(p - c)
    if (d <= 0.5 + snap && d < dist) {
      best = c
      dist = d
    }
  }
  return best
}

export const SOLO = {
  split: 0.8, // semitones from the note's own median …
  hold: 0.15, // … for this long: a melisma, a new note in the syllable
  trim: 0.03, // seconds left out at each end of a note for its pitch (scoops, consonants)
  reach: 0.3, // seconds after a syllable starts to look for voice when it starts unvoiced
  lineEnd: 4, // at most this long for a line's last syllable
  gap: 0.15, // seconds unvoiced that end a note
  blip: 0.12, // seconds: a syllable's first note shorter than this, …
  hopFirst: 5, // … this many semitones from a longer one after it, is not the syllable's pitch
  hop: 7, // a later note in a syllable this far from the one before …
  hopMax: 0.25, // … and shorter than this is another voice or a glitch, not a melisma
  fold: 10, // a note this far from the notes around it (the median of `around` either side) is moved an octave when that brings it within `foldTo`
  foldTo: 5,
  around: 3,
  guess: true, // a syllable with no pitch under it is written on its neighbour's pitch rather than left out
  guessLength: 0.5, // seconds at most for such a note
  guessReach: 3, // seconds to the neighbour it borrows from
}

/** Voiced frames of [a, b) seconds cut into steady runs: [{ first, last, pitches }]: a new run where the pitch moves `split`+ semitones and stays `hold` s. */
function steadyRuns(contour, voiced, a, b, o, hop, offset) {
  const from = Math.max(0, Math.round((a - offset) / hop))
  const to = Math.min(contour.length, Math.round((b - offset) / hop))
  const hold = Math.max(1, Math.round(o.hold / hop))
  const gap = Math.max(1, Math.round(o.gap / hop))
  const runs = []
  let cur = null
  let away = []
  let unvoiced = 0
  for (let t = from; t < to; t += 1) {
    const m = contour[t]
    if (!voiced[t] || Number.isNaN(m)) {
      unvoiced += 1
      if (cur && unvoiced >= gap) cur.closed = true
      continue
    }
    unvoiced = 0
    if (!cur || cur.closed) {
      if (cur?.closed) {
        // After a breath inside the syllable: a re-sung note only if the pitch moved; else the same note goes on.
        const c = median(cur.pitches)
        if (Math.abs(m - c) < o.split) {
          cur.closed = false
        } else {
          cur = { first: t, last: t, pitches: [m] }
          runs.push(cur)
          away = []
          continue
        }
      } else {
        cur = { first: t, last: t, pitches: [m] }
        runs.push(cur)
        continue
      }
    }
    const c = median(cur.pitches)
    const off = m - c
    if (Math.abs(off) >= o.split && (!away.length || Math.sign(away[0][1] - c) === Math.sign(off))) {
      away.push([t, m])
      if (away.length >= hold) {
        cur = { first: away[0][0], last: t, pitches: away.map((x) => x[1]) }
        runs.push(cur)
        away = []
      }
      continue
    }
    for (const [, p] of away) cur.pitches.push(p)
    away = []
    cur.pitches.push(m)
    cur.last = t
  }
  if (cur && away.length) {
    for (const [, p] of away) cur.pitches.push(p)
    cur.last = away.at(-1)[0]
  }
  return runs
}

/** A run's pitch: the median of its frames, `trim` s off each end when it is long enough to spare them. */
function stablePitch(run, hop, trim) {
  const k = Math.round(trim / hop)
  const p = run.pitches
  return median(p.length > 4 * k + 3 ? p.slice(k, p.length - k) : p)
}

/**
 * Timed syllables → the solo's notes (Basic Pitch's shape) and words for
 * placeLyrics. `syllables`: [{ text, word (index), start, lineEnd }] in
 * sung order (`lineEnd` on a line's last syllable: where the line's window
 * ends). `f0`: trackPitch's { hz, db, hop, offset }. `scale`: scaleOf's.
 * `minGap` (s): the least time between two syllables' starts (a sixteenth
 * of the song: closer, and the arranger's grid would put them on one
 * note). Returns { notes, syllables: [{ text, word, start, notes: n }] }
 * (start the syllable's first note's; syllables with no voice anywhere
 * near are left out).
 */
export function syllableNotes(syllablesIn, f0, { scale = null, minGap = 0.1, voiced = null, ...options } = {}) {
  const o = { ...SOLO, ...options }
  const { hz, hop = 0.01, offset = 0 } = f0
  const isVoiced = voiced ?? voicedFrames(f0)
  const contour = Float64Array.from(hz, (f) => (f > 0 ? midiOf(f) : Number.NaN))
  // Starts at least minGap apart, in order.
  const syl = syllablesIn.map((s) => ({ ...s }))
  for (let i = 1; i < syl.length; i += 1) if (syl[i].start < syl[i - 1].start + minGap) syl[i].start = syl[i - 1].start + minGap
  const notes = []
  const out = []
  syl.forEach((s, i) => {
    const next = syl[i + 1]
    const end = Math.min(next ? next.start : Infinity, s.lineEnd ?? Infinity, s.start + (s.lineEnd !== undefined || !next ? o.lineEnd : Infinity))
    let runs = steadyRuns(contour, isVoiced, s.start, end, o, hop, offset)
    if (!runs.length) runs = steadyRuns(contour, isVoiced, s.start, Math.min(end, s.start + o.reach) + o.reach, o, hop, offset)
    if (!runs.length) {
      // No pitch heard under the syllable (the backing covers the singer, or a spoken word): it still gets its note, on its neighbour's pitch (filled in below).
      if (!o.guess) return
      const stop = Math.min(end, s.start + o.guessLength)
      notes.push({ startTimeSeconds: s.start, durationSeconds: Math.max(0.09, stop - s.start), pitchMidi: null, amplitude: 0.4 })
      out.push({ text: s.text, word: s.word, start: s.start, notes: 1, guessed: true })
      return
    }
    // Each run → a note; the first starts with the syllable; neighbours on one note after snapping are one note.
    const made = []
    for (const r of runs) {
      const pitch = toScale(stablePitch(r, hop, o.trim), scale)
      const startT = offset + r.first * hop - hop / 2
      const stopT = Math.min(end, offset + r.last * hop + hop / 2)
      const last = made.at(-1)
      if (last && last.pitch === pitch) last.stop = stopT
      else made.push({ pitch, start: startT, stop: stopT })
    }
    // An octave jump inside one syllable, short and between two notes that agree: the tracker's octave error.
    for (let k = 1; k < made.length - 1; k += 1) {
      const d = made[k].pitch - made[k - 1].pitch
      if (Math.abs(d) >= 11 && made[k + 1].stop - made[k].start < 0.3 && Math.abs(made[k + 1].pitch - made[k - 1].pitch) <= 2) made[k].pitch -= 12 * Math.round(d / 12)
    }
    // A hop to another voice (or a glitch) inside the syllable: a short first note a fourth or more from a longer one after it gives way to that one; a later short note a fifth or more from the note before it goes.
    while (made.length > 1 && made[0].stop - made[0].start < o.blip && Math.abs(made[1].pitch - made[0].pitch) >= o.hopFirst && made[1].stop - made[1].start > made[0].stop - made[0].start) made.shift()
    for (let k = 1; k < made.length; k += 1) {
      if (Math.abs(made[k].pitch - made[k - 1].pitch) >= o.hop && made[k].stop - made[k].start < o.hopMax) {
        made.splice(k, 1)
        k -= 1
      }
    }
    made[0].start = s.start
    const merged = []
    for (const m of made) {
      const last = merged.at(-1)
      if (last && last.pitch === m.pitch) last.stop = m.stop
      else merged.push(m)
    }
    for (const m of merged) {
      const stop = Math.max(m.stop, m.start + 0.09)
      notes.push({ startTimeSeconds: m.start, durationSeconds: Math.min(stop, next ? next.start : Infinity) - m.start, pitchMidi: m.pitch, amplitude: 0.8 })
    }
    out.push({ text: s.text, word: s.word, start: s.start, notes: merged.length })
  })
  // Guessed notes take the pitch of the nearest heard note before them (after, at the start), when one lies within `guessReach` s; the rest are left out.
  notes.forEach((n, i) => {
    if (n.pitchMidi !== null) return
    let k = i - 1
    while (k >= 0 && notes[k].guess === false) k -= 1
    const before = k >= 0 && n.startTimeSeconds - notes[k].startTimeSeconds <= o.guessReach ? notes[k] : null
    const after = notes.slice(i + 1).find((x) => x.pitchMidi !== null)
    const from = before ?? (after && after.startTimeSeconds - n.startTimeSeconds <= o.guessReach ? after : null)
    if (from) n.pitchMidi = from.pitchMidi
    else n.guess = false
  })
  const dropped = new Set(notes.filter((n) => n.pitchMidi === null).map((n) => n.startTimeSeconds))
  for (let i = notes.length - 1; i >= 0; i -= 1) if (notes[i].pitchMidi === null) notes.splice(i, 1)
  for (let i = out.length - 1; i >= 0; i -= 1) if (out[i].guessed && dropped.has(out[i].start)) out.splice(i, 1)
  for (const n of notes) delete n.guess
  // Octave errors against the line around each note.
  notes.forEach((n, i) => {
    const near = []
    for (let k = Math.max(0, i - o.around); k <= Math.min(notes.length - 1, i + o.around); k += 1) if (k !== i && Math.abs(notes[k].startTimeSeconds - n.startTimeSeconds) < 6) near.push(notes[k].pitchMidi)
    if (near.length < 2) return
    const c = median(near)
    if (Math.abs(n.pitchMidi - c) < o.fold) return
    const folded = n.pitchMidi - 12 * Math.round((n.pitchMidi - c) / 12)
    if (Math.abs(folded - c) <= o.foldTo) n.pitchMidi = folded
  })
  return { notes: notes.filter((n) => n.durationSeconds > 0.02), syllables: out }
}
