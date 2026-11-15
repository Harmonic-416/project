/**
 * The sung tune as notes, from an f0 tracker rather than a note model:
 * Basic Pitch is a polyphonic note transcriber, and on a separated vocal
 * it chops a held note into sixteenths and loses the quiet ones. A pitch
 * tracker made for singing hears the voice frame by frame; the notes are
 * then cut from its contour.
 *
 *   trackPitch    RMVPE (Wei et al., Interspeech 2023; MIT weights from
 *                 RVC) or its smaller cousin FCPE (MIT), in the ONNX export
 *                 Scicom-intl publishes on Hugging Face: 16 kHz mono in,
 *                 the mel spectrogram inside the graph, a 360-bin salience
 *                 every 10 ms out, decoded as the models' own Python does
 *                 (a salience-weighted mean of the 9 bins about the peak,
 *                 voiced when the peak clears a threshold).
 *   segmentNotes  the contour → notes: median-filtered, a note opened when
 *                 the voice starts, closed at a gap of 40 ms or more, or
 *                 split where the pitch moves more than 0.6 semitone from
 *                 the note's own median and stays there 80 ms (a new note,
 *                 not a scoop or vibrato), or where the voice dips in
 *                 loudness between two syllables on one pitch; each note's
 *                 pitch the median of its frames; under 80 ms dropped.
 *                 Notes come out in Basic Pitch's shape ({ startTimeSeconds,
 *                 durationSeconds, pitchMidi, amplitude }) so the arranger
 *                 takes them as it takes Basic Pitch's.
 *
 * Pure but for trackPitch's model; segmentNotes and resample are
 * unit-tested in app/tests/pitch.test.js.
 */

export const RATE = 16000
export const HOP = 160 // samples: 10 ms

const BINS = 360
// RMVPE (as CREPE): 20 cents a bin from 1997.38 cents above 10 Hz (32.70 Hz). FCPE: 360 bins evenly spaced in cents from 32.7 to 1975.5 Hz.
const RMVPE_CENTS = Float64Array.from({ length: BINS }, (_, k) => 1997.3794084376191 + 20 * k)
const FCPE_LOW = 1200 * Math.log2(32.7 / 10)
const FCPE_HIGH = 1200 * Math.log2(1975.5 / 10)
const FCPE_CENTS = Float64Array.from({ length: BINS }, (_, k) => FCPE_LOW + ((FCPE_HIGH - FCPE_LOW) * k) / (BINS - 1))

/**
 * Each model's decoding: its bins in cents, the voicing threshold the export
 * was tuned to (lowest frame error on PTDB-TUG, per the model cards), and
 * where frame 0 lies (FCPE's STFT is uncentred: half a hop late).
 */
export const PITCH_MODELS = {
  rmvpe: { cents: RMVPE_CENTS, threshold: 0.35, offset: 0 },
  fcpe: { cents: FCPE_CENTS, threshold: 0.33, offset: 0.005 },
}

// The pinned exports (MIT), for the browser; the worker downloads the same files (worker/arranger/models.js).
export const MODEL_URLS = {
  rmvpe: 'https://huggingface.co/Scicom-intl/rmvpe-onnx/resolve/df25b8a1296f183d0bd8ddabeb616f0dcbf26d54/rmvpe.onnx',
  fcpe: 'https://huggingface.co/Scicom-intl/fcpe-onnx/resolve/11b6e6f968224227acd682cee8397ebe5b1821e5/fcpe.onnx',
}

const CHUNK = 30 // seconds of audio per model run (RMVPE's memory grows with the input)
const MARGIN = 1 // seconds of context either side of a chunk, dropped from its output

/**
 * `x` (mono at `from` Hz) at `to` Hz: windowed-sinc interpolation, low-passed
 * below the lower Nyquist so nothing folds back. Enough for a pitch tracker,
 * not for listening.
 */
export function resample(x, from, to, { taps = 16 } = {}) {
  if (from === to) return Float32Array.from(x)
  const ratio = to / from
  const n = Math.floor(x.length * ratio)
  const out = new Float32Array(n)
  const cutoff = Math.min(1, ratio) * 0.95 // of the input's Nyquist
  const half = Math.ceil(taps / Math.min(1, cutoff))
  for (let i = 0; i < n; i += 1) {
    const centre = i / ratio
    const first = Math.max(0, Math.ceil(centre - half))
    const last = Math.min(x.length - 1, Math.floor(centre + half))
    let sum = 0
    let weight = 0
    for (let j = first; j <= last; j += 1) {
      const d = j - centre
      const arg = Math.PI * d * cutoff
      const sinc = d === 0 ? 1 : Math.sin(arg) / arg
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)) // Hann
      sum += x[j] * sinc * w
      weight += sinc * w
    }
    out[i] = weight ? sum / weight : 0
  }
  return out
}

/** One frame of salience (`sal`, BINS long at `at`) → { cents, confidence }: the weighted mean of the 9 bins about the peak. */
function decodeFrame(sal, at, cents) {
  let peak = 0
  for (let k = 1; k < BINS; k += 1) if (sal[at + k] > sal[at + peak]) peak = k
  let sum = 0
  let weight = 0
  for (let k = Math.max(0, peak - 4); k <= Math.min(BINS - 1, peak + 4); k += 1) {
    const w = Math.max(0, sal[at + k])
    sum += w * cents[k]
    weight += w
  }
  return { cents: weight > 1e-12 ? sum / weight : cents[peak], confidence: sal[at + peak] }
}

const sessions = new Map() // model (bytes or URL) → session, opened once

/**
 * f0 every 10 ms of `audio` (mono, 16 kHz): { hz (0 where unvoiced),
 * confidence (the peak salience), hop (seconds), offset (seconds of frame 0),
 * threshold }. `runtime` is an onnxruntime module, `model` the ONNX bytes or
 * URL, `kind` 'rmvpe' or 'fcpe'. Long audio goes through in 30 s chunks with
 * a second of context each side.
 */
export async function trackPitch(audio, { runtime, model, kind = 'rmvpe', threshold = null, onProgress, signal } = {}) {
  const spec = PITCH_MODELS[kind]
  if (!spec) throw new Error(`No such pitch model: ${kind}`)
  if (!runtime) throw new Error('trackPitch needs an onnxruntime module')
  const url = model ?? MODEL_URLS[kind]
  let session = sessions.get(url)
  if (!session) {
    // ONNX Runtime's full graph optimization takes minutes on RMVPE (17 min on an i9) and buys nothing measurable; the basic passes are skipped too.
    session = await runtime.InferenceSession.create(url, { graphOptimizationLevel: 'disabled' })
    sessions.set(url, session)
  }
  const frames = Math.floor(audio.length / HOP) + 1
  const hz = new Float32Array(frames)
  const confidence = new Float32Array(frames)
  const voicedAt = threshold ?? spec.threshold
  const chunk = CHUNK * RATE
  const margin = MARGIN * RATE
  for (let start = 0; start < audio.length || start === 0; start += chunk) {
    signal?.throwIfAborted()
    const from = Math.max(0, start - margin)
    const to = Math.min(audio.length, start + chunk + margin)
    const piece = audio.slice(from, to)
    const output = await session.run({ audio: new runtime.Tensor('float32', piece, [1, piece.length]) })
    const sal = (output.salience ?? Object.values(output)[0]).data
    const got = sal.length / BINS
    const skip = Math.round((start - from) / HOP)
    const first = start / HOP
    const last = Math.min(frames, Math.floor((start + chunk) / HOP) + (start + chunk >= audio.length ? 1 : 0))
    for (let f = first; f < last; f += 1) {
      const k = f - first + skip
      if (k >= got) break
      const { cents, confidence: c } = decodeFrame(sal, k * BINS, spec.cents)
      confidence[f] = c
      hz[f] = c > voicedAt ? 10 * 2 ** (cents / 1200) : 0
    }
    onProgress?.(Math.min(1, (start + chunk) / audio.length))
    if (start + chunk >= audio.length) break
  }
  return { hz, confidence, hop: HOP / RATE, offset: spec.offset, threshold: voicedAt }
}

/** The loudness of `audio` (mono, `rate`) every `hop` seconds, in dB, over a window two hops long centred on each frame. */
export function loudness(audio, { rate = RATE, hop = HOP / RATE, frames = Math.floor(audio.length / (hop * rate)) + 1 } = {}) {
  const step = Math.round(hop * rate)
  const out = new Float32Array(frames)
  for (let f = 0; f < frames; f += 1) {
    const from = Math.max(0, f * step - step)
    const to = Math.min(audio.length, f * step + step)
    let sum = 0
    for (let i = from; i < to; i += 1) sum += audio[i] * audio[i]
    out[f] = 10 * Math.log10(to > from ? sum / (to - from) + 1e-10 : 1e-10)
  }
  return out
}

const midiOf = (hz) => 69 + 12 * Math.log2(hz / 440)

function median(values) {
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
}

/** `contour` (MIDI, NaN unvoiced) median-filtered over `width` frames, over voiced frames only; unvoiced frames stay NaN. */
export function medianFilter(contour, width = 7) {
  const half = width >> 1
  const out = new Float64Array(contour.length)
  const window = []
  for (let t = 0; t < contour.length; t += 1) {
    if (Number.isNaN(contour[t])) {
      out[t] = Number.NaN
      continue
    }
    window.length = 0
    for (let k = Math.max(0, t - half); k <= Math.min(contour.length - 1, t + half); k += 1) if (!Number.isNaN(contour[k])) window.push(contour[k])
    out[t] = median(window)
  }
  return out
}

/** Frames where a note on one pitch should be re-struck: the loudness falls `dip` dB below the peaks either side (within `reach` frames) and comes back. */
function loudnessDips(db, { dip, reach }) {
  const cuts = new Set()
  if (!db) return cuts
  for (let t = 1; t < db.length - 1; t += 1) {
    if (!(db[t] <= db[t - 1] && db[t] < db[t + 1])) continue // a local minimum
    let before = -Infinity
    let after = -Infinity
    for (let k = Math.max(0, t - reach); k < t; k += 1) before = Math.max(before, db[k])
    for (let k = t + 1; k <= Math.min(db.length - 1, t + reach); k += 1) after = Math.max(after, db[k])
    if (Math.min(before, after) - db[t] >= dip) cuts.add(t)
  }
  return cuts
}

export const SEGMENT = {
  width: 7, // frames of the median filter
  gap: 0.04, // seconds unvoiced that end a note
  jump: 0.6, // semitones from the note's median …
  hold: 0.08, // … held this long: a new note
  minDur: 0.08, // seconds: shorter is a slide or a consonant
  dip: 6, // dB: a loudness dip this deep re-strikes a note on one pitch …
  dipReach: 12, // … measured against the loudest frames this close either side
}

/**
 * f0 (trackPitch's { hz, hop, offset }) → notes in Basic Pitch's shape,
 * sorted by start. `db` (optional, loudness's, one per frame) lets a dip in
 * loudness split two syllables sung on one pitch. Options as SEGMENT.
 */
export function segmentNotes({ hz, confidence = null, hop = HOP / RATE, offset = 0 }, { db = null, ...options } = {}) {
  const { width, gap, jump, hold, minDur, dip, dipReach } = { ...SEGMENT, ...options }
  const contour = medianFilter(Float64Array.from(hz, (f) => (f > 0 ? midiOf(f) : Number.NaN)), width)
  const gapFrames = Math.max(1, Math.round(gap / hop))
  const holdFrames = Math.max(1, Math.round(hold / hop))
  const dips = loudnessDips(db, { dip, reach: dipReach })
  const notes = []
  let note = null // { first, last, pitches: [], conf: [] }
  let unvoiced = 0
  const close = () => {
    if (!note) return
    const start = offset + note.first * hop - hop / 2
    const end = offset + note.last * hop + hop / 2
    if (end - start >= minDur) {
      const conf = note.conf.length ? note.conf.reduce((a, b) => a + b, 0) / note.conf.length : 0.5
      notes.push({ startTimeSeconds: Math.max(0, start), durationSeconds: end - Math.max(0, start), pitchMidi: Math.round(median(note.pitches)), amplitude: Math.min(1, conf) })
    }
    note = null
  }
  const open = (t, pitches = [], conf = []) => {
    note = { first: t, last: t, pitches, conf }
  }
  let away = [] // frames since the pitch left the note's median: [t, pitch, conf]
  for (let t = 0; t < contour.length; t += 1) {
    const m = contour[t]
    if (Number.isNaN(m)) {
      unvoiced += 1
      if (unvoiced >= gapFrames) {
        close()
        away = []
      }
      continue
    }
    unvoiced = 0
    const c = confidence ? confidence[t] : 0.5
    if (!note) {
      open(t, [m], [c])
      continue
    }
    if (dips.has(t) && t - note.first >= holdFrames) {
      close()
      open(t, [m], [c])
      away = []
      continue
    }
    const centre = median(note.pitches)
    const off = m - centre
    if (Math.abs(off) > jump && (!away.length || Math.sign(away[0][1] - centre) === Math.sign(off))) {
      away.push([t, m, c])
      if (away.length >= holdFrames) {
        // Moved and stayed: the note ended where the pitch left it.
        note.last = away[0][0] - 1
        close()
        open(away[0][0], away.map((a) => a[1]), away.map((a) => a[2]))
        note.last = t
        away = []
      }
      continue
    }
    // Back near the note (a scoop or a wobble): its frames belong to the note.
    for (const [, p, q] of away) {
      note.pitches.push(p)
      note.conf.push(q)
    }
    away = []
    note.pitches.push(m)
    note.conf.push(c)
    note.last = t
  }
  if (note && away.length) {
    for (const [, p, q] of away) {
      note.pitches.push(p)
      note.conf.push(q)
    }
    note.last = away.at(-1)[0]
  }
  close()
  return notes
}

/**
 * `notes` (segmentNotes') without those far quieter than the singing:
 * what a separator leaks into the vocal stem while the singer rests is
 * faint next to the voice itself. `db` is loudness's (one per frame, from
 * `offset` every `hop` s); a note goes when its median loudness is more
 * than `below` dB under the loud end (95th percentile) of the stem's voiced
 * frames. A per-pitch test against the mix (bleed.js, built for guitar)
 * would also drop sung notes the band doubles.
 */
export function dropQuiet(notes, db, { hop = HOP / RATE, offset = 0, below = 25 } = {}) {
  const frameOf = (t) => Math.min(db.length - 1, Math.max(0, Math.round((t - offset) / hop)))
  const levels = notes.map((n) => {
    const from = frameOf(n.startTimeSeconds)
    const to = Math.max(from + 1, frameOf(n.startTimeSeconds + n.durationSeconds))
    return median(db.subarray(from, to))
  })
  const voiced = notes.flatMap((n) => Array.from(db.subarray(frameOf(n.startTimeSeconds), frameOf(n.startTimeSeconds + n.durationSeconds))))
  if (!voiced.length) return notes
  voiced.sort((a, b) => a - b)
  const loud = voiced[Math.floor(0.95 * (voiced.length - 1))]
  return notes.filter((_, i) => levels[i] >= loud - below)
}
