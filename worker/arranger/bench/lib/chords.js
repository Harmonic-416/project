/**
 * Chord vocabulary shared by the bench: kinds → intervals, names, and the
 * mir_eval-style reductions the metrics use.
 */

export const INTERVALS = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], 5: [0, 7],
  7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim7: [0, 3, 6, 9], hdim7: [0, 3, 6, 10],
  minmaj7: [0, 3, 7, 11], maj6: [0, 4, 7, 9], min6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2],
  min9: [0, 3, 7, 10, 2], aug7: [0, 4, 8, 10],
}

/** The app's chord qualities (guitar/practice/chordNames.js) → bench kinds. */
export const APP_KIND = { major: 'maj', minor: 'min', 7: '7', maj7: 'maj7', m7: 'm7', sus2: 'sus2', sus4: 'sus4', dim: 'dim', aug: 'aug', 5: '5' }

export const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const SUFFIX = { maj: '', min: 'm', 7: '7', maj7: 'maj7', m7: 'm7', dim: 'dim', aug: 'aug', sus2: 'sus2', sus4: 'sus4', 5: '5' }
export const label = (c) => (c && c.root !== null && c.root !== undefined ? NAMES[c.root] + (SUFFIX[c.kind] ?? c.kind) : 'N')

const ROOTS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
/** 'F#m' → { root: 6, kind: 'min' }, 'N' → null. */
export function parseChord(name) {
  if (name === 'N') return null
  const m = name.match(/^([A-G])([#b]?)(.*)$/)
  if (!m) throw new Error(`bad chord ${name}`)
  const root = (ROOTS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
  const kind = { '': 'maj', m: 'min', 7: '7', maj7: 'maj7', m7: 'm7', dim: 'dim', aug: 'aug', sus2: 'sus2', sus4: 'sus4', 5: '5' }[m[3]]
  if (!kind) throw new Error(`bad chord kind ${name}`)
  return { root, kind }
}

/** mir_eval 'majmin' reduction: 'maj' | 'min' | 'N', or null for a chord outside the vocabulary (excluded when it's the reference). */
export function majmin(c) {
  if (!c) return 'N'
  const iv = INTERVALS[c.kind]
  if (!iv) return null
  const third = iv.includes(4) ? 4 : iv.includes(3) ? 3 : null
  if (!iv.includes(7) || third === null) return null
  // A seventh/sixth chord reduces to its triad, as mir_eval's majmin does for maj7/7/min7.
  return third === 4 ? 'maj' : 'min'
}

export const tones = (c) => (INTERVALS[c.kind] ?? [0, 4, 7]).map((i) => (c.root + i) % 12)

/**
 * Best chord for a pitch-class weight vector (12) with an optional bass
 * pitch class, among `kinds`: cosine to binary templates, root weighted,
 * a bonus when the bass is the root. Returns { root, kind } or null when
 * the vector is empty.
 */
export function matchChord(weights, bass = null, kinds = ['maj', 'min', '7', 'm7', 'maj7', 'dim', 'sus4']) {
  const norm = Math.hypot(...weights)
  if (!norm) return null
  let best = null
  for (const kind of kinds) {
    for (let root = 0; root < 12; root += 1) {
      const t = new Array(12).fill(0)
      for (const i of INTERVALS[kind]) t[(root + i) % 12] = i === 0 ? 1.2 : 1
      const tn = Math.hypot(...t)
      let score = t.reduce((s, v, pc) => s + (v * weights[pc]) / (tn * norm), 0)
      if (bass === root) score += 0.08
      if (INTERVALS[kind].length > 3) score -= 0.03 // prefer a triad when it fits as well
      if (!best || score > best.score) best = { root, kind, score }
    }
  }
  return { root: best.root, kind: best.kind }
}
