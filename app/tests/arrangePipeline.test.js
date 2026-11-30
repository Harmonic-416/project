import { beforeEach, describe, expect, it, vi } from 'vitest'

// arrangeAudio's stages with the models mocked out: which model runs on which audio, per front end.
const calls = vi.hoisted(() => ({ list: [] }))
const log = (name, detail = null) => calls.list.push(detail === null ? name : `${name}:${detail}`)

// A sung C major scale, one note a beat (0.5 s), from 1 s.
const SCALE = [60, 62, 64, 65, 67, 69, 71, 72]
const sung = () => SCALE.map((midi, i) => ({ startTimeSeconds: 1 + i * 0.5, durationSeconds: 0.45, pitchMidi: midi, amplitude: 0.6 }))
const SECONDS = 6
const BEATS = Array.from({ length: 12 }, (_, i) => i * 0.5)

vi.mock('../src/tabs/guitar/song/transcribe/separate.js', () => ({
  separateSource: async ([left, right], { source }) => (log('separateSource', source), [left, right]),
  separateSources: async ([left, right], { sources }) => (log('separateSources', Object.keys(sources).join('+')), Object.fromEntries(Object.keys(sources).map((k) => [k, [left, right]]))),
}))
vi.mock('../src/tabs/guitar/song/follow/refineWithBasicPitch.js', () => ({
  frameTime: (frame) => frame * 0.0116,
  transcribeAudio: async (audio) => (log('basicPitchNotes', audio.tag), { notes: sung() }),
  evaluateAudio: async (audio) => (log('basicPitchFrames', audio.tag), { frames: [] }),
}))
vi.mock('../src/tabs/guitar/song/transcribe/bleed.js', () => ({ dropBleed: (notes) => notes }))
vi.mock('../src/tabs/guitar/song/transcribe/beats.js', () => ({
  trackBeats: async () => (log('beats'), { beats: BEATS, beatsPerBar: 4, firstDownbeat: 0 }),
}))
vi.mock('../src/tabs/vocal/arrange/pitch.js', () => ({
  RATE: 16000,
  resample: (x) => x,
  trackPitch: async () => (log('trackPitch'), { hz: new Float32Array(10), confidence: new Float32Array(10), hop: 0.01, offset: 0 }),
  loudness: () => new Float32Array(10),
  segmentNotes: () => sung(),
  dropQuiet: (notes) => notes,
}))

const { arrangeAudio } = await import('../src/tabs/vocal/arrange/pipeline.js')

// Each signal tagged so the mocks can say which one they were given.
const tagged = (tag, n) => Object.assign(new Float32Array(n).fill(0.1), { tag })
const audio = () => ({ left: new Float32Array(SECONDS * 44100), right: new Float32Array(SECONDS * 44100), song: tagged('song', SECONDS * 22050) })
// toModelRate: the stems come back as the same buffers; tag them by the order arrangeAudio asks for them.
const stemTags = ['vocals', 'band', 'bass']
const options = (extra = {}) => {
  let n = 0
  return { toModelRate: async () => tagged(stemTags[n++] ?? 'stem', SECONDS * 22050), models: { runtime: {}, separator: new Uint8Array(1), beats: new Uint8Array(1), basicPitch: {} }, voicing: 'solo_ttbb', ...extra }
}

beforeEach(() => {
  calls.list = []
})

describe('arrangeAudio front ends', () => {
  it('runs the classic front end by default, exactly the stages it always ran', async () => {
    const solo = vi.fn()
    const result = await arrangeAudio(audio(), options({ solo }))
    expect(calls.list).toEqual(['separateSource:vocals', 'basicPitchNotes:vocals', 'basicPitchFrames:song', 'beats'])
    expect(result.frontEnd).toBe('classic')
    // The solo hook needs the singer's f0, which the classic front end never computes.
    expect(solo).not.toHaveBeenCalled()
    expect(result.solo).toEqual({ path: 'tracked', reason: 'needs the separation front end and a pitch tracker', info: null })
    expect(result.form).toBeNull()
  })

  it('with no solo hook says nothing about the solo', async () => {
    const result = await arrangeAudio(audio(), options())
    expect(result.solo).toBeNull()
  })

  it('separation: one pass for three stems, the pitch tracker on the singer, chords from the band and bass', async () => {
    const result = await arrangeAudio(audio(), options({ frontEnd: 'separation', models: { ...options().models, pitch: { kind: 'rmvpe', model: new Uint8Array(1) } } }))
    expect(calls.list).toEqual(['separateSources:vocals+bass+band', 'trackPitch', 'basicPitchFrames:band', 'basicPitchFrames:bass', 'beats'])
    expect(result.frontEnd).toBe('separation')
  })

  it('separation with pitch: null keeps Basic Pitch for the tune', async () => {
    await arrangeAudio(audio(), options({ frontEnd: 'separation', models: { ...options().models, pitch: null } }))
    expect(calls.list).toContain('basicPitchNotes:vocals')
    expect(calls.list).not.toContain('trackPitch')
  })

  it('refuses a front end it does not know', async () => {
    await expect(arrangeAudio(audio(), options({ frontEnd: 'magic' }))).rejects.toThrow('No such front end')
  })
})

describe('the solo hook (lyrics-first)', () => {
  const separation = (solo, lyrics = null) => options({ frontEnd: 'separation', solo, lyrics, models: { ...options().models, pitch: { kind: 'rmvpe', model: new Uint8Array(1) } } })

  it('replaces the tune and the words, skips Whisper, and keeps one note a syllable', async () => {
    const notes = SCALE.map((midi, i) => ({ startTimeSeconds: 1 + i * 0.25, durationSeconds: 0.2, pitchMidi: midi, amplitude: 0.7 }))
    const words = ['There', 'were', 'bells', 'on', 'a', 'hill', 'but', 'I'].map((text, i) => ({ text, start: 1 + i * 0.25, end: 1.2 + i * 0.25, syllables: [{ text, start: 1 + i * 0.25 }] }))
    const solo = vi.fn(async ({ voice, f0, beats }) => {
      expect(voice.tag).toBe('vocals')
      expect(f0.db).toBeDefined()
      expect(beats).toEqual(BEATS)
      return { notes, words, info: { lines: 1, aligned: 1 } }
    })
    const lyrics = vi.fn(async () => [])
    const result = await arrangeAudio(audio(), separation(solo, lyrics))
    expect(solo).toHaveBeenCalledOnce()
    expect(lyrics).not.toHaveBeenCalled()
    expect(result.solo).toEqual({ path: 'lyrics-first', reason: null, info: { lines: 1, aligned: 1 } })
    // Eight sixteenth-note syllables, eight notes, each with its word (tidy would have merged some).
    const tune = result.parts[result.melodyPart].events
    expect(tune.filter((e) => e.lyric).map((e) => e.lyric.text)).toEqual(words.map((w) => w.text))
    // The beat was tracked once, for the solo, and reused.
    expect(calls.list.filter((c) => c === 'beats')).toHaveLength(1)
  })

  it('falls back to the tracked tune and Whisper when the hook gives a reason', async () => {
    const lyrics = vi.fn(async () => null)
    const result = await arrangeAudio(audio(), separation(async () => ({ reason: 'LRCLIB has no synced lyrics for this song' }), lyrics))
    expect(lyrics).toHaveBeenCalledOnce()
    expect(result.solo).toEqual({ path: 'tracked', reason: 'LRCLIB has no synced lyrics for this song', info: null })
  })

  it('falls back when the hook throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await arrangeAudio(audio(), separation(async () => {
      throw new Error('aligner download: HTTP 503')
    }))
    expect(result.solo.path).toBe('tracked')
    expect(result.solo.reason).toBe('failed: aligner download: HTTP 503')
    warn.mockRestore()
  })
})
