import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gridChords, leadLine } from '../../../../app/src/tabs/vocal/arrange/arrange.js'
import { APP_KIND } from '../lib/chords.js'
import { fromBeats, lookupAlign, readTune } from '../lookup/align.js'
import { readSheet } from '../lookup/sheet.js'

/**
 * The lookup arranger: the song's published lyrics and chord sheet
 * (bench/lookup-data/<id>.json, or LOOKUP_DATA=<dir>), lined up with the
 * recording (bench/lookup/align.js), fed to the arranger in place of the
 * chords and words the audio decomposition produces. Everything else is
 * the saved front end's (--analysis-from: notes, beats, bars, beat
 * profiles) and the same back end (arrangeSong), so a comparison with the
 * baseline isolates the input.
 *
 *   - chords: the sheet's, per beat (arrangeSong's `chords`, with
 *     `profiles` left out so the arranger takes them as given rather than
 *     heard again, and `chordGrid: 'beat'` so a change stays on the beat
 *     the alignment put it on); beats the sheet does not cover (intro,
 *     solo, outro) keep the arranger's own, held by the half-bar
 *     (gridChords) as before. LOOKUP_CHORD_GRID=half holds every beat by
 *     the half-bar instead (the grid before 2026-11-30, 3/4: whole bar).
 *   - words: the lyric syllables placed on the tune's notes, given to
 *     arrangeSong as timed words (its placeLyrics writes them).
 *   - fallback: no lookup file, or an alignment below align.js's
 *     THRESHOLDS → the audio's chords (the baseline's path, profiles
 *     included) and / or the analysis' own words (Whisper's, if its
 *     front end ran the words stage; else none); recorded in `info`.
 *
 * Contract as baseline.js. Needs a saved analysis (--analysis-from or
 * --reuse-analysis): it never runs the models. LOOKUP_BACKEND=<path to an
 * arrange.js> runs another back end (e.g. Strategy B's texture engine);
 * LOOKUP_ARRANGE_OPTS='{"texture":true}' adds options to its arrangeSong;
 * LOOKUP_PASS2=1 also times the chords by the placed words (align.js step 4).
 * LOOKUP_CHORDS=audio keeps the audio's chords (the words alone from the
 * lookup): with ARRANGER_SOLO=lyrics, the production pipeline's analogue.
 */

export const name = 'lookup'

/** Printed at the top of the run's summary.md (run.js). */
export const notes = [
  'The lookup adapter: published lyrics and chord sheets (bench/lookup-data/, gathered from the web by song title; see SOURCES.md there) aligned to the saved front end (bench/lookup/align.js) and fed to arrangeSong in place of the audio\'s chords and words. Tune, beats and bars are the analysis\' own (--analysis-from), so the written-tune rows equal that analysis\' adapter (baseline or A).',
  '',
  '- **Lyric placement** is measured on amazing_grace and ode_to_joy only: the only synthetic songs whose source score has words (twinkle\'s, the generated melodies\' and because\'s have none). The audio path scores 0 here by construction: the bench runs no Whisper (words: null in the saved analyses), and the synthetic voice sings vowels, so even Whisper would hear no words. That is not a measurement of the audio path on real songs.',
  '- The synthetic songs repeat one verse, so "first pass" is the fair lyric number: a lookup that sings verse 2\'s words on the second pass is right about the song and wrong about the bench\'s truth. ode_to_joy scores 0 because the lookup found Schiller\'s German words; the score sings the English hymn.',
  '- Chords are timed from the beats alone (pass 1); LOOKUP_PASS2=1 also times them by the placed words (worse on this bench). The adapter notes table lists which songs fell back to the audio\'s chords / no words and why.',
].join('\n')

const HERE = new URL('../', import.meta.url).pathname

export async function setup() {
  const backend = process.env.LOOKUP_BACKEND
  const mod = backend ? await import(pathToFileURL(backend).href) : await import('../../../../app/src/tabs/vocal/arrange/arrange.js')
  const options = process.env.LOOKUP_ARRANGE_OPTS ? JSON.parse(process.env.LOOKUP_ARRANGE_OPTS) : {}
  const chordGrid = process.env.LOOKUP_CHORD_GRID === 'half' ? 'half' : 'beat'
  return { arrangeSong: mod.arrangeSong, options, chordGrid, dataDir: process.env.LOOKUP_DATA || join(HERE, 'lookup-data'), backend: backend ?? 'baseline' }
}

/**
 * The chords fed to the arranger. 'beat': the sheet's chords as the
 * alignment timed them, and on the beats off the sheet what the half-bar
 * grid (gridChords) made of them before. 'half': as aligned; the
 * arranger's gridChords then holds every beat by the half-bar.
 */
export function sheetChords(aligned, bars, chordGrid) {
  if (chordGrid !== 'beat' || !aligned.sheet) return aligned.chords
  const held = gridChords(aligned.chords, bars)
  return aligned.chords.map((c, b) => (aligned.sheet[b] ? c : held[b]))
}

const SOLO = { runtime: null }

/** The lyrics-first solo for song `id` from the cached singer, or null. */
async function lyricsSolo(id, analysis, data, aligned) {
  const dir = process.env.SOLO_CACHE
  if (!dir || !existsSync(join(dir, id, 'vocals.wav')) || !existsSync(join(dir, id, 'f0.vocals.json'))) return null
  const { execFileSync } = await import('node:child_process')
  const { lyricsFirstSolo } = await import('../../lyricsFirst.js')
  const { beatClock } = await import('../../../../app/src/tabs/guitar/song/transcribe/beatWarp.js')
  SOLO.runtime ??= await import('onnxruntime-node')
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, id, 'vocals.wav'), '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 2 ** 31 })
  const vocals = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 4)))
  const f0 = JSON.parse(readFileSync(join(dir, id, 'f0.vocals.json'), 'utf8'))
  return lyricsFirstSolo(vocals, f0, {
    synced: data.lyrics.synced ?? null,
    lrcDuration: data.lyrics.lrclib?.duration ?? null,
    sung: aligned.sung,
    dpWords: aligned.wordsOk ? aligned.words : null,
    period: beatClock(analysis.bars.beats).period,
    runtime: SOLO.runtime,
    cacheDir: process.env.CACHE_DIR || join(process.env.HOME, '.cache/harmonic-arranger'),
    emissionsFile: join(dir, id, 'mms.logp.bin'),
  })
}

export async function run(ctx, { title, voicings, analysisFile }) {
  if (!analysisFile || !existsSync(analysisFile)) throw new Error(`the lookup adapter needs a saved analysis (--analysis-from): ${analysisFile}`)
  const stages = {}
  const analysis = JSON.parse(readFileSync(analysisFile, 'utf8'))
  const id = basename(analysisFile, '.json')
  const dataFile = join(ctx.dataDir, `${id}.json`)
  let t = Date.now()
  const data = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, 'utf8')) : null
  const sheet = data && (data.found?.lyrics !== false || data.found?.chords !== false) ? readSheet(data) : null
  const aligned = lookupAlign(analysis, sheet, { pass2: process.env.LOOKUP_PASS2 === '1' })
  // LOOKUP_CHORDS=audio: the sheet's words only, the chords heard from the audio (production has no chord-sheet source).
  if (process.env.LOOKUP_CHORDS === 'audio') aligned.chords = null
  stages.align = Date.now() - t
  const info = { ...aligned.info, data: data ? basename(dataFile) : null, backend: ctx.backend }
  if (data && !sheet) info.reasons = ['the lookup found neither lyrics nor chords']

  // What the arranger is fed: the sheet's chords as given (no profiles: not heard again), the sheet's words.
  const fed = aligned.chords ? { ...analysis, chords: sheetChords(aligned, analysis.bars, ctx.chordGrid), profiles: null } : { ...analysis }
  // On the sheet's chords, the grid the arranger holds them on (the audio's chords, when falling back, are heard again as the baseline's).
  const grid = aligned.chords ? { chordGrid: ctx.chordGrid } : {}
  info.chordGrid = aligned.chords ? ctx.chordGrid : null
  // Words that fall back keep the analysis' own (Whisper's, on a front end that ran the words stage; null in the bench's saved analyses).
  fed.words = aligned.words ?? analysis.words ?? null
  if (!aligned.words && analysis.words?.length) info.words = 'audio'
  let soloOpts = {}
  // ARRANGER_SOLO=lyrics: the solo built from the lyrics (worker/arranger/lyricsFirst.js) on the cached singer (SOLO_CACHE/<id>/vocals.wav, f0.vocals.json).
  if (process.env.ARRANGER_SOLO === 'lyrics' && data?.lyrics) {
    t = Date.now()
    const solo = await lyricsSolo(id, analysis, data, aligned)
    stages.solo = Date.now() - t
    if (solo) {
      fed.notes = solo.notes
      fed.words = solo.words
      info.solo = solo.info
      info.words = 'lyrics-first'
      soloOpts = { tidyTune: false }
    } else info.solo = { fallback: 'no windows or no cached singer' }
  }
  const tune = readTune({ ...analysis, notes: fed.notes })
  const toTime = fromBeats(analysis.bars.beats)
  const toSeconds = (q) => toTime(tune.origin + q)
  const outputs = {}
  for (const voicing of voicings) {
    t = Date.now()
    const result = ctx.arrangeSong(fed, { voicing, title, ...grid, ...soloOpts, ...ctx.options })
    stages[`arrange:${voicing}`] = Date.now() - t
    outputs[voicing] = { musicXml: result.musicXml, melodyPart: result.melodyPart, transpose: result.shift, toSeconds, key: { tonic: result.key.tonic, minor: result.key.minor } }
  }

  // Front-end diagnostics: the tune as heard, the chords the arranger was fed (before its half-bar grid), the beats.
  const beats = analysis.bars.beats
  const fedChords = aligned.chords ?? aligned.audioChords ?? analysis.chords
  const chordSegs = fedChords.map((c, i) => ({ start: beats[i], end: beats[i + 1] ?? beats[i] + 0.5, root: c ? c.root : null, kind: c ? APP_KIND[c.kind] ?? c.kind : null }))
  return {
    stages,
    outputs,
    info,
    diagnostics: { melody: leadLine(fed.notes).map((n) => ({ start: n.start, end: n.end, midi: n.midi })), chords: chordSegs, beats },
  }
}
