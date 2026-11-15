/**
 * A sung melody without a singer: a small Klatt-style formant synthesiser.
 * A glottal pulse train (KLGLOTT88-like, with jitter, shimmer and
 * aspiration) goes through a cascade of time-varying formant resonators;
 * each note is a syllable — a consonant sung just before the beat (a
 * fricative, a nasal, a plosive, a liquid or a glide) and a vowel that
 * starts on the note — with formant transitions between them, a scoop into
 * notes sung after a breath, and a singer's vibrato. It sounds like a
 * robot choir member, but a vocal separator and a pitch tracker hear it as
 * a voice, and the notes it sings are known exactly.
 */

// Vowel targets: F1–F4 (Hz) and bandwidths.
const VOWELS = {
  a: [800, 1200, 2600, 3500],
  e: [500, 1750, 2500, 3500],
  i: [300, 2200, 2950, 3700],
  o: [500, 850, 2500, 3400],
  u: [330, 800, 2300, 3300],
  ae: [650, 1700, 2500, 3500],
  ah: [650, 1100, 2550, 3500],
}
const BW = [70, 90, 140, 200]
// Open vowels, a breathy source, jitter and a wide vibrato by default: with
// close vowels (i, u), a clean source and a narrow vibrato, htdemucs takes
// stretches of the voice for a synth and leaves them out of its vocal stem
// (measured on twinkle: 0–20% of the voice kept in some 5 s windows; with
// these defaults 66–99%, mostly > 90%).
const OPEN_VOWELS = ['a', 'e', 'o', 'ae', 'ah']

// Consonants: kind, formant locus (the transition starts there), frication band (Hz) and level.
const CONSONANTS = {
  s: { kind: 'fric', band: [5500, 1500], level: 0.5, locus: [300, 1800, 2700, 3500] },
  sh: { kind: 'fric', band: [2800, 1000], level: 0.5, locus: [300, 1900, 2500, 3400] },
  f: { kind: 'fric', band: [6000, 3500], level: 0.25, locus: [300, 1100, 2400, 3400] },
  h: { kind: 'asp', level: 0.35, locus: null },
  m: { kind: 'nasal', locus: [250, 1100, 2300, 3300] },
  n: { kind: 'nasal', locus: [250, 1600, 2600, 3400] },
  l: { kind: 'liquid', locus: [350, 1100, 2700, 3500] },
  w: { kind: 'liquid', locus: [300, 650, 2300, 3300] },
  d: { kind: 'stop', band: [3500, 2000], level: 0.6, locus: [300, 1700, 2600, 3500] },
  t: { kind: 'stop', band: [4500, 2500], level: 0.8, locus: [300, 1800, 2600, 3500], aspirated: true },
  k: { kind: 'stop', band: [2000, 1200], level: 0.7, locus: [300, 1900, 2300, 3400], aspirated: true },
  b: { kind: 'stop', band: [1200, 1500], level: 0.5, locus: [300, 800, 2300, 3300] },
}
const CONSONANT_NAMES = Object.keys(CONSONANTS)
const LEAD = 0.07 // seconds a consonant comes before its note

function rng(seed) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** Klatt resonator with coefficients recomputed when f or bw change. */
class Resonator {
  constructor(rate) {
    this.T = 1 / rate
    this.y1 = 0
    this.y2 = 0
    this.set(500, 100)
  }
  set(f, bw) {
    const c = -Math.exp(-2 * Math.PI * bw * this.T)
    const b = 2 * Math.exp(-Math.PI * bw * this.T) * Math.cos(2 * Math.PI * f * this.T)
    this.a = 1 - b - c
    this.b = b
    this.c = c
  }
  step(x) {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

/**
 * notes: [{ start, end (seconds), midi }] (one at a time) → Float32Array
 * mono at `rate`, `seconds` long. Options: `seed`, `consonants` (share of
 * notes that start with one), `breath` (aspiration level), `jitterAmount`,
 * `vowels` (names from VOWELS), `vibrato` ([min depth, random extra], semitones).
 */
export function singVoice(notes, seconds, { rate = 44100, seed = 1, consonants = 0.85, breath = 0.14, jitterAmount = 0.04, vowels = OPEN_VOWELS, vibrato = [0.35, 0.25] } = {}) {
  const random = rng(seed)
  const n = Math.ceil(seconds * rate)
  // Per-sample control tracks.
  const f0 = new Float32Array(n)
  const voice = new Float32Array(n) // voicing amplitude
  const noise = new Float32Array(n) // frication amplitude
  const noiseBand = new Float32Array(n) // frication centre
  const noiseBw = new Float32Array(n)
  const asp = new Float32Array(n) // aspiration through the formants
  const formants = [0, 1, 2, 3].map(() => new Float32Array(n))
  const nasal = new Float32Array(n)

  let lastVowel = VOWELS.ah
  notes.forEach((note, i) => {
    const prev = notes[i - 1]
    const legato = prev && note.start - prev.end < 0.05
    const hz = 440 * 2 ** ((note.midi - 69) / 12)
    const fromHz = legato ? 440 * 2 ** ((prev.midi - 69) / 12) : hz * 2 ** (-0.7 / 12)
    const vowel = VOWELS[vowels[Math.floor(random() * vowels.length)]]
    const cName = random() < consonants ? CONSONANT_NAMES[Math.floor(random() * CONSONANT_NAMES.length)] : null
    const cons = cName ? CONSONANTS[cName] : null
    const vibRate = 5 + random() * 1.2
    const vibDepth = vibrato[0] + random() * vibrato[1]
    const vibPhase = random() * 2 * Math.PI
    const loud = 0.7 + 0.3 * random()
    const dur = note.end - note.start
    const consStart = note.start - (cons ? LEAD : 0)
    const from = Math.max(0, Math.floor(consStart * rate))
    const to = Math.min(n, Math.ceil(note.end * rate))
    const next = notes[i + 1]
    const breathAfter = !next || next.start - note.end > 0.05
    const release = breathAfter ? 0.08 : 0
    const end2 = Math.min(n, Math.ceil((note.end + release) * rate))
    for (let s = from; s < end2; s += 1) {
      const t = s / rate - note.start // seconds from the vowel's onset
      // Pitch: a scoop, then vibrato after 0.2 s.
      const glide = t < 0.07 ? fromHz + (hz - fromHz) * (0.5 - 0.5 * Math.cos((Math.PI * Math.max(0, t)) / 0.07)) : hz
      const vib = vibDepth * Math.min(1, Math.max(0, (t - 0.2) / 0.3)) * Math.sin(2 * Math.PI * vibRate * t + vibPhase)
      f0[s] = glide * 2 ** (vib / 12)
      // Formants: from the consonant's locus (or the last vowel) to this vowel over 80 ms.
      const locus = cons?.locus ?? lastVowel
      const k = Math.min(1, Math.max(0, (t + 0.01) / 0.08))
      for (let j = 0; j < 4; j += 1) formants[j][s] = locus[j] + (vowel[j] - locus[j]) * k
      let v = 0
      if (t < 0 && cons) {
        // The consonant.
        const ct = t + LEAD // 0 … LEAD
        if (cons.kind === 'fric') {
          noise[s] = cons.level * Math.min(1, ct / 0.02)
          noiseBand[s] = cons.band[0]
          noiseBw[s] = cons.band[1]
        } else if (cons.kind === 'asp') asp[s] = cons.level
        else if (cons.kind === 'nasal' || cons.kind === 'liquid') {
          v = 0.45
          if (cons.kind === 'nasal') nasal[s] = 1
        } else if (cons.kind === 'stop') {
          // Closure, then a burst 15 ms before the vowel (and aspiration for t/k).
          if (ct > LEAD - 0.015) {
            noise[s] = cons.level
            noiseBand[s] = cons.band[0]
            noiseBw[s] = cons.band[1]
            if (cons.aspirated) asp[s] = 0.25
          } else if (cons.band[0] < 1500) v = 0.15 // a voiced closure (b)
        }
      } else {
        const attack = Math.min(1, Math.max(0, t) / 0.03)
        v = attack * (1 - 0.12 * Math.min(1, t / Math.max(0.1, dur)))
        if (t > dur) v *= Math.max(0, 1 - (t - dur) / Math.max(release, 1e-3))
      }
      voice[s] = Math.max(voice[s], v * loud)
    }
    // Hold the pitch through a legato join so the source never stops.
    if (!breathAfter) for (let s = to; s < Math.min(n, Math.ceil(next.start * rate)); s += 1) f0[s] = hz
    lastVowel = vowel
  })

  // Synthesis.
  const out = new Float32Array(n)
  const cascade = [0, 1, 2, 3].map(() => new Resonator(rate))
  const nasalPole = new Resonator(rate)
  nasalPole.set(270, 100)
  const fric = new Resonator(rate)
  let phase = 0
  let period = 0.005
  let jitter = 1
  let shimmer = 1
  let prevPulse = 0
  for (let s = 0; s < n; s += 1) {
    if (s % 32 === 0) {
      for (let j = 0; j < 4; j += 1) if (formants[j][s]) cascade[j].set(formants[j][s], BW[j] * (nasal[s] ? 1.6 : 1))
      if (noiseBand[s]) fric.set(noiseBand[s], noiseBw[s])
    }
    const hz = f0[s] || 0
    let pulse = 0
    if (hz > 0) {
      phase += (hz * jitter) / rate
      if (phase >= 1) {
        phase -= 1
        jitter = 1 + (random() - 0.5) * jitterAmount
        shimmer = 1 + (random() - 0.5) * 0.1
      }
      const oq = 0.6
      const x = phase / oq
      pulse = phase < oq ? 6.75 * x * x * (1 - x) : 0
      period = 1 / hz
    }
    // Radiation: the derivative of the glottal flow.
    const dpulse = (pulse - prevPulse) * (rate * period * 0.25)
    prevPulse = pulse
    const white = random() * 2 - 1
    const open = pulse > 0 ? 1 : 0.3
    let src = voice[s] * shimmer * dpulse + (asp[s] + breath * voice[s]) * white * open
    for (const r of cascade) src = r.step(src)
    let y = src
    if (nasal[s]) y = 0.5 * nasalPole.step(y) + 0.2 * y
    else nasalPole.step(0)
    y += noise[s] * fric.step(white) * 0.6
    out[s] = y
  }
  // Normalise and take out DC.
  let peak = 0
  let dc = 0
  for (let s = 0; s < n; s += 1) {
    dc = 0.999 * dc + 0.001 * out[s]
    out[s] -= dc
    peak = Math.max(peak, Math.abs(out[s]))
  }
  if (peak > 0) for (let s = 0; s < n; s += 1) out[s] *= 0.9 / peak
  return out
}
