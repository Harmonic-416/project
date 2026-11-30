import { decodeFile, resample } from '../../guitar/song/transcribe/audio.js'
import { dropBleed } from '../../guitar/song/transcribe/bleed.js'
import { bassByBeat, beatChroma, recognizeChords } from '../../guitar/song/transcribe/chords.js'
import { loadRuntime } from '../../guitar/song/transcribe/onnx.js'
import { arrangeSong } from './arrange.js'

/**
 * A song → a new choral arrangement of it, on this device (nothing is
 * uploaded):
 *
 *   decode    the file, then at each model's rate (guitar/…/audio.js)
 *   isolate   the singer pulled out of the band (separate.js, htdemucs_6s's
 *             vocals)
 *   melody    Basic Pitch on the vocals, without what the band bled into
 *             them (bleed.js); arrange.js cuts it to one line
 *   words     the lyrics, when the caller can hear them (the worker:
 *             Whisper and LRCLIB; lyrics.js places them)
 *   harmony   Basic Pitch on the whole song, for its chord on every beat
 *             (chords.js); the whole song, not the band alone, so an a
 *             cappella recording has chords too
 *   beats     Beat This! on the whole song (beats.js)
 *   arrange   the tune and the chords → the parts (arrange.js)
 *
 * That is the `classic` front end, the default and the only one the
 * browser runs. The worker can ask for `frontEnd: 'separation'`
 * (ARRANGER_FRONT=separation), which changes three stages:
 *
 *   isolate   one pass of htdemucs_6s for three stems: the singer, the
 *             bass, and the band without singer or drums
 *   melody    RMVPE (or FCPE), a pitch tracker made for singing, on the
 *             singer at 16 kHz; its contour cut into notes (pitch.js),
 *             without notes far fainter than the singing (the band
 *             leaking into the stem). A `solo` hook may then replace the
 *             tune and the words with a solo built from known lyrics.
 *   harmony   Basic Pitch on the band (no singer to tilt the chroma, no
 *             drums to blur it), and on the bass stem for the root
 *             (bassByBeat); the whole song when the band is near silent
 *             (a cappella)
 *
 * The models are the Guitar tab's transcription models, loaded only when
 * an arrangement starts and cached by the browser after the first time.
 */

// Each stage's share of the progress bar on the CPU (`weight`) and on a graphics card (`gpuWeight`).
export const STAGES = [
  { id: 'decode', label: 'Reading the audio', weight: 0.03, gpuWeight: 0.06 },
  { id: 'isolate', label: 'Isolating the singer', weight: 0.5, gpuWeight: 0.36 },
  { id: 'melody', label: 'Listening to the melody', weight: 0.15, gpuWeight: 0.2 },
  { id: 'words', label: 'Listening for the words', weight: 0.08, gpuWeight: 0.1 },
  { id: 'harmony', label: 'Listening for the chords', weight: 0.15, gpuWeight: 0.2 },
  { id: 'beats', label: 'Finding the beat', weight: 0.06, gpuWeight: 0.04 },
  { id: 'arrange', label: 'Writing the parts', weight: 0.02, gpuWeight: 0.02 },
]

export const MAX_SECONDS = 10 * 60
export const MAX_BYTES = 100 * 1024 * 1024
const RATE = 22050 // Basic Pitch's and Beat This!'s

/**
 * Basic Pitch on a singer: a man's low E2 to a soprano's high C6; onsets
 * inferred where a pitch gets stronger, since sung notes glide into one
 * another without a fresh attack the way a plucked string has one.
 */
export const SINGING = { onset: 0.5, frame: 0.3, minFrames: 7, minHz: 80, maxHz: 1050, inferOnsets: true, melodia: false }

// The band (no singer, no drums) and its parts, summed from htdemucs_6s's sources in one pass.
export const STEMS = { vocals: 'vocals', bass: 'bass', band: ['bass', 'other', 'guitar', 'piano'] }
const QUIET_BAND = 0.1 // the band's RMS below this share of the song's: an a cappella recording, chords from the song
const QUIET_NOTE = 30 // dB under the singing: a note this faint in the vocal stem is the band leaking into it
export const STEM_BASS_BONUS = 0.12 // chords.js's bonus for the root in the bass, when the bass was heard on its own

const rms = (x) => {
  let sum = 0
  for (let i = 0; i < x.length; i += 1) sum += x[i] * x[i]
  return Math.sqrt(sum / Math.max(1, x.length))
}

/** "Weezer - Song (Official Video).mp3" → "Weezer - Song (Official Video)". */
const titleOf = (filename) => filename.replace(/\.[a-z0-9]+$/i, '').trim() || 'Recording'

/**
 * Arrange `file` (a File or Blob with a name) in the browser: decoded and
 * resampled with Web Audio, the models from the app (see arrangeAudio).
 * Options are arrangeAudio's; `title` defaults to the file's name.
 */
export async function arrangeFile(file, { onProgress, signal, title, ...options } = {}) {
  if (file.size > MAX_BYTES) throw new Error('That file is over 100 MB. Try a shorter recording.')
  const { gpu } = await loadRuntime()
  onProgress?.({ stage: 'decode', label: STAGES[0].label, value: 0, device: gpu ? 'gpu' : 'cpu' })
  let decoded
  try {
    decoded = await decodeFile(file)
  } catch {
    throw new Error('This file couldn’t be read as audio. Try an MP3, WAV, M4A or OGG.')
  }
  if (decoded.duration > MAX_SECONDS) throw new Error('That recording is over 10 minutes. Try a shorter one.')
  const song = (await resample(decoded, 1, RATE)).getChannelData(0)
  const stereo = await resample(decoded, 2, 44100)
  signal?.throwIfAborted()
  // To mono at Basic Pitch's rate, through Web Audio like the rest.
  const toModelRate = async ([left, right]) => {
    const stem = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: 44100 })
    stem.copyToChannel(left, 0)
    stem.copyToChannel(right, 1)
    return (await resample(stem, 1, RATE)).getChannelData(0)
  }
  return arrangeAudio(
    { left: stereo.getChannelData(0), right: stereo.getChannelData(1), song },
    { ...options, onProgress, signal, gpu: Boolean(gpu), toModelRate, title: title || titleOf(file.name ?? '') },
  )
}

/**
 * The stages after decoding, wherever the audio came from (the browser,
 * or the arranger worker on a server, worker/arranger/): `left`/`right`
 * the song at 44.1 kHz, `song` mono at 22.05 kHz. `toModelRate([left,
 * right])` turns a separated stem into mono 22.05 kHz. `models` are
 * the worker's ({ runtime (onnxruntime), separator, beats (model bytes),
 * basicPitch, and for the separation front end pitch ({ model: bytes,
 * kind: 'rmvpe' | 'fcpe' } or null for Basic Pitch on the singer) }), or
 * the app's own when left out. `frontEnd`: 'classic' (the default: the
 * stages above, exactly as before) or 'separation' (see the top of this
 * file). `lyrics(vocals)` (optional) returns the sung words ([{ text,
 * start, end }], lyrics.js) for the separated vocals, or null.
 * `solo({ voice, f0, beats })` (optional, separation front end only) returns {
 * notes, words, info } built from known lyrics (the worker's lyrics-first
 * solo, ARRANGER_SOLO=lyrics) to replace the tracked tune and the words,
 * or { reason } / null to keep them. `gpu` weights the progress bar.
 * `harmonyFrom` 'song' makes the separation front end hear the chords
 * from the whole song with no bass stem (for comparing the two). Other
 * options are arrangeSong's (`voicing`, `melodyPart`, `keepKey`,
 * `texture`, `title`), plus `onProgress({ stage, label, value, device })`
 * (`value` the whole job's 0 … 1), `signal` (an AbortSignal) and
 * `onAnalysis({ notes, chords, bars, words, profiles })` (what the models
 * heard, before the parts are written: the worker saves it to try the
 * arranger again without the models). Returns arrangeSong's result with
 * `title`, `frontEnd`, and `solo` ({ path: 'lyrics-first' | 'tracked',
 * reason, info }); throws when no singing is heard.
 */
export async function arrangeAudio({ left, right, song }, { toModelRate, models = {}, frontEnd = 'classic', lyrics = null, solo = null, gpu = false, harmonyFrom = 'band', onProgress, onAnalysis = null, signal, title = 'Recording', ...options } = {}) {
  if (frontEnd !== 'classic' && frontEnd !== 'separation') throw new Error(`No such front end: ${frontEnd}`)
  const separation = frontEnd === 'separation'
  let device = gpu ? 'gpu' : 'cpu'
  const share = (s) => (gpu ? s.gpuWeight : s.weight)
  let done = 0
  const stage = (id) => {
    const at = STAGES.findIndex((s) => s.id === id)
    done = STAGES.slice(0, at).reduce((sum, s) => sum + share(s), 0)
    const { label } = STAGES[at]
    const weight = share(STAGES[at])
    onProgress?.({ stage: id, label, value: done, device })
    return (fraction) => onProgress?.({ stage: id, label, value: done + weight * Math.min(1, Math.max(0, fraction)), device })
  }
  const { runtime, separator, beats: beatModel, basicPitch: model } = models
  const testing = runtime ? { runtime, model: separator } : {}

  const { separateSource, separateSources } = await import('../../guitar/song/transcribe/separate.js')
  const isolate = {
    onProgress: stage('isolate'),
    onDevice: (where) => {
      device = where
    },
    signal,
    ...testing,
  }
  const stems = separation ? await separateSources([left, right], { sources: STEMS, ...isolate }) : { vocals: await separateSource([left, right], { source: 'vocals', ...isolate }) }
  const vocals = await toModelRate(stems.vocals)
  const band = separation ? await toModelRate(stems.band) : null
  const bass = separation ? await toModelRate(stems.bass) : null

  const basicPitch = await import('../../guitar/song/follow/refineWithBasicPitch.js')
  const pitchModel = !separation ? null : models.pitch === undefined ? { kind: 'rmvpe' } : models.pitch
  let notes
  let singer = null // the singer at 16 kHz and its f0, for the `solo` hook
  if (pitchModel) {
    const { RATE: PITCH_RATE, dropQuiet, loudness, resample: resampleTo, segmentNotes, trackPitch } = await import('./pitch.js')
    const progress = stage('melody')
    const voice = resampleTo(vocals, RATE, PITCH_RATE)
    const ort = runtime ?? (await loadRuntime()).ort
    const f0 = await trackPitch(voice, { runtime: ort, model: pitchModel.model, kind: pitchModel.kind, onProgress: progress, signal })
    const db = loudness(voice, { frames: f0.hz.length })
    // Not bleed.js: its test against the mix drops the sung notes the band doubles (a third of the voiced frames on the bench's songs).
    notes = dropQuiet(segmentNotes(f0, { db }), db, { offset: f0.offset, below: QUIET_NOTE })
    singer = { voice, f0: { ...f0, db } }
  } else {
    const { notes: heard } = await basicPitch.transcribeAudio(vocals, { thresholds: SINGING, onProgress: stage('melody'), signal, basicPitch: model })
    notes = dropBleed(heard, vocals, song)
  }
  if (!notes.length) throw new Error('No singing was heard in this recording.')

  // The lyrics-first solo (the worker's hook, ARRANGER_SOLO=lyrics): the tune and words built from known lyrics, timed on the singer. First, so Whisper is skipped when it works.
  let soloPath = null
  let soloWords = null
  let bars = null
  if (solo) {
    let built = null
    let reason = null
    if (!singer) reason = 'needs the separation front end and a pitch tracker'
    else {
      stage('words')
      // The beat first (it is needed anyway), so the solo knows how close two syllables' notes may be.
      const { trackBeats } = await import('../../guitar/song/transcribe/beats.js')
      bars = await trackBeats(song, { signal, ...(runtime ? { runtime, model: beatModel } : {}) })
      built = await solo({ ...singer, beats: bars.beats }).catch((err) => {
        console.warn('[arranger] lyrics-first solo failed; keeping the tracked tune:', err)
        reason = `failed: ${err.message}`
        return null
      })
      signal?.throwIfAborted()
    }
    if (built?.notes?.length) {
      notes = built.notes
      soloWords = built.words
      soloPath = { path: 'lyrics-first', reason: null, info: built.info ?? null }
    } else soloPath = { path: 'tracked', reason: reason ?? built?.reason ?? 'no solo was built', info: built?.info ?? null }
  }

  // The words heard (Whisper + LRCLIB, the worker's hook), unless the lyrics-first solo brought its own.
  let words = soloPath?.path === 'lyrics-first' ? soloWords : null
  if (lyrics && soloPath?.path !== 'lyrics-first') {
    stage('words')
    words = await lyrics(vocals)
    signal?.throwIfAborted()
  }

  // The band's chords (separation), or the song's: the classic front end, or next to no band (a cappella).
  const banded = separation && harmonyFrom === 'band' && rms(band) >= QUIET_BAND * rms(song)
  const harmony = stage('harmony')
  const { frames } = await basicPitch.evaluateAudio(banded ? band : song, { onProgress: (v) => harmony(banded ? v / 2 : v), signal, basicPitch: model })
  const bassFrames = banded ? (await basicPitch.evaluateAudio(bass, { onProgress: (v) => harmony(0.5 + v / 2), signal, basicPitch: model })).frames : null

  const beatsProgress = stage('beats')
  if (!bars) {
    const { trackBeats } = await import('../../guitar/song/transcribe/beats.js')
    bars = await trackBeats(song, { onProgress: beatsProgress, signal, ...(runtime ? { runtime, model: beatModel } : {}) })
  }

  stage('arrange')
  const profiles = bars.beats.length ? beatChroma(frames, basicPitch.frameTime, bars.beats) : []
  if (bassFrames && profiles.length) {
    const roots = bassByBeat(bassFrames, basicPitch.frameTime, bars.beats)
    roots.forEach((root, b) => {
      if (root !== null) profiles[b] = { ...profiles[b], bass: root, bassBonus: STEM_BASS_BONUS }
    })
  }
  const chords = profiles.length ? recognizeChords(profiles, bars) : []
  onAnalysis?.({ notes, chords, bars, words, profiles })
  // A lyrics-first solo has one note a syllable: none of them is a tracker's stray for tidy to fold away.
  const given = soloPath?.path === 'lyrics-first' ? { tidyTune: false } : {}
  const result = arrangeSong({ notes, chords, bars, words, profiles }, { ...options, ...given, title })
  if (!result) throw new Error('No singing was heard in this recording.')
  onProgress?.({ stage: 'arrange', label: STAGES.at(-1).label, value: 1, device })
  return { ...result, title, frontEnd, solo: soloPath }
}
