import { describe, expect, it } from 'vitest'
import { HOP, RATE, dropQuiet, loudness, medianFilter, resample, segmentNotes, trackPitch } from '../src/tabs/vocal/arrange/pitch.js'

const hop = HOP / RATE
const hzOf = (midi) => 440 * 2 ** ((midi - 69) / 12)

/** A contour from runs of [midi or null, seconds] at 10 ms a frame, with an optional wobble (semitones, Hz). */
function contour(runs, { vibrato = 0, rate = 5.5 } = {}) {
  const hz = []
  for (const [midi, seconds] of runs) {
    const n = Math.round(seconds / hop)
    for (let i = 0; i < n; i += 1) {
      const t = hz.length * hop
      hz.push(midi === null ? 0 : hzOf(midi + vibrato * Math.sin(2 * Math.PI * rate * t)))
    }
  }
  return { hz: Float32Array.from(hz), hop, offset: 0 }
}

const pitches = (notes) => notes.map((n) => n.pitchMidi)

describe('cutting a pitch contour into notes', () => {
  it('makes one note of a held pitch, in Basic Pitch’s note shape', () => {
    const notes = segmentNotes(contour([[null, 0.2], [64, 0.5], [null, 0.2]]))
    expect(notes).toHaveLength(1)
    const [note] = notes
    expect(Object.keys(note).sort()).toEqual(['amplitude', 'durationSeconds', 'pitchMidi', 'startTimeSeconds'])
    expect(note.pitchMidi).toBe(64)
    expect(note.startTimeSeconds).toBeCloseTo(0.2, 1)
    expect(note.durationSeconds).toBeCloseTo(0.5, 1)
  })

  it('splits at a step held long enough, not at a scoop into the note', () => {
    expect(pitches(segmentNotes(contour([[60, 0.3], [62, 0.3], [64, 0.3]])))).toEqual([60, 62, 64])
    // A 50 ms scoop from a semitone below is part of the note.
    expect(pitches(segmentNotes(contour([[63, 0.05], [64, 0.4]])))).toEqual([64])
  })

  it('keeps a note through vibrato and a short dropout, and ends it at a 40 ms gap', () => {
    expect(pitches(segmentNotes(contour([[67, 0.8]], { vibrato: 0.5 })))).toEqual([67])
    expect(pitches(segmentNotes(contour([[67, 0.3], [null, 0.02], [67, 0.3]])))).toEqual([67])
    expect(pitches(segmentNotes(contour([[67, 0.3], [null, 0.05], [67, 0.3]])))).toEqual([67, 67])
  })

  it('drops notes under 80 ms', () => {
    expect(pitches(segmentNotes(contour([[60, 0.3], [null, 0.1], [72, 0.05], [null, 0.1], [62, 0.3]])))).toEqual([60, 62])
  })

  it('re-strikes one pitch where the voice dips between syllables', () => {
    const f0 = contour([[65, 0.6]])
    const db = Float32Array.from(f0.hz, (_, t) => (t >= 28 && t <= 32 ? -40 + Math.abs(t - 30) * 2 : -20))
    expect(pitches(segmentNotes(f0, { db }))).toEqual([65, 65])
    expect(pitches(segmentNotes(f0))).toEqual([65])
  })

  it('median-filters over voiced frames only', () => {
    const out = medianFilter(Float64Array.from([60, 60, 72, 60, 60, Number.NaN, 61]), 3)
    expect(Array.from(out.slice(0, 5))).toEqual([60, 60, 60, 60, 60])
    expect(Number.isNaN(out[5])).toBe(true)
    expect(out[6]).toBe(61)
  })
})

describe('dropping what leaked into the vocal stem', () => {
  it('drops a note far fainter than the singing, keeps the quieter sung ones', () => {
    const f0 = contour([[60, 0.5], [null, 0.2], [62, 0.5], [null, 0.2], [64, 0.5]])
    const notes = segmentNotes(f0)
    const db = Float32Array.from(f0.hz, (_, t) => (t < 50 ? -12 : t < 120 ? -40 : -20))
    expect(pitches(dropQuiet(notes, db, { below: 25 }))).toEqual([60, 64])
    expect(pitches(dropQuiet(notes, db, { below: 30 }))).toEqual([60, 62, 64])
  })
})

describe('resampling and loudness', () => {
  it('keeps a tone’s pitch from 22.05 kHz to 16 kHz', () => {
    const from = 22050
    const x = Float32Array.from({ length: from / 2 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / from))
    const y = resample(x, from, RATE)
    expect(y.length).toBe(RATE / 2)
    let crossings = 0
    for (let i = 1; i < y.length; i += 1) if (y[i - 1] < 0 && y[i] >= 0) crossings += 1
    expect(crossings).toBeGreaterThanOrEqual(218)
    expect(crossings).toBeLessThanOrEqual(221)
  })

  it('gives one loudness per frame, louder where the sound is', () => {
    const x = Float32Array.from({ length: RATE }, (_, i) => (i < RATE / 2 ? 0.01 : 0.5) * Math.sin(i / 3))
    const db = loudness(x)
    expect(db.length).toBe(RATE / HOP + 1)
    expect(db[75] - db[25]).toBeGreaterThan(30)
  })
})

describe('tracking the pitch with an ONNX model', () => {
  /** A stand-in for onnxruntime whose model answers every frame with a peak on bin `bin`. */
  function fakeRuntime(bin) {
    const runs = []
    class Tensor {
      constructor(type, data, dims) {
        Object.assign(this, { type, data, dims })
      }
    }
    const InferenceSession = {
      async create() {
        return {
          async run({ audio }) {
            runs.push(audio.dims[1])
            const frames = Math.floor(audio.dims[1] / HOP) + 1
            const data = new Float32Array(frames * 360)
            for (let f = 0; f < frames; f += 1) data[f * 360 + bin] = 0.9
            return { salience: { data, dims: [1, frames, 360] } }
          },
        }
      },
    }
    return { runtime: { Tensor, InferenceSession }, runs }
  }

  it('decodes RMVPE’s 20-cent bins and covers a long recording in chunks', async () => {
    const { runtime, runs } = fakeRuntime(168) // 1997.38 + 20 × 168 cents re 10 Hz ≈ 220.8 Hz
    const audio = new Float32Array(RATE * 70)
    const f0 = await trackPitch(audio, { runtime, model: 'fake-rmvpe.onnx' })
    expect(f0.hz.length).toBe(70 * 100 + 1)
    expect(runs.length).toBe(3)
    expect(f0.hz.every((h) => Math.abs(h - 220.8) < 0.5)).toBe(true)
    expect(f0.offset).toBe(0)
  })

  it('calls a frame unvoiced below the threshold', async () => {
    const { runtime } = fakeRuntime(100)
    const f0 = await trackPitch(new Float32Array(RATE), { runtime, model: 'fake-quiet.onnx', threshold: 0.95 })
    expect(f0.hz.every((h) => h === 0)).toBe(true)
  })
})
