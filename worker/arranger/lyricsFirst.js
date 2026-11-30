import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { alignLetters, alignSpan, emissionsFor } from './forcedAlign.js'
import { lineWords, lrcOffset, scaleOf, syllableNotes, voicedFrames } from '../../app/src/tabs/vocal/arrange/solo.js'

/**
 * The lyrics-first solo (ARRANGER_SOLO=lyrics; app/…/vocal/arrange/solo.js
 * has the musical half): the song's known lyric lines, each in a time
 * window, are force-aligned on the separated singer with MMS
 * (forcedAlign.js, CC BY-NC weights), one alignment per line window over
 * one pass of the model's emissions; each syllable's start comes from its
 * first letter, and syllableNotes reads its note(s) off the singer's f0.
 *
 * Windows, best first:
 *   synced   LRCLIB's line times, when its track is this recording (its
 *            duration within 3 s of the audio's): shifted by lrcOffset
 *            against the voiced frames; a line runs to the next line's
 *            time (an empty line, LRCLIB's instrumental marker, ends it).
 *   sung     the lookup aligner's sung lines (bench/lookup/align.js), for
 *            a recording that is not LRCLIB's (a cover): each line's first
 *            to last note, half a second either side.
 * A line the aligner can't place (score below MIN_SCORE: the words aren't
 * there, or the window is wrong) has its syllables spread over the window's
 * voiced onsets instead, and is counted in `info.spread`.
 */

const MIN_SCORE = -6 // mean letter log-probability below which a line's alignment is not trusted
const TRUST_SUNG = -3 // in a `sung` window, below this the lookup aligner's own syllable times are kept (the words may not be audible: a vowel-only voice)
const DURATION_MATCH = 3 // seconds: LRCLIB's track is this recording

/**
 * The bars a lyrics-first solo must clear to replace the tracked tune in
 * production: most lines placed by the aligner (not spread over the
 * window), nearly every syllable on a note, and enough lines to be the
 * song rather than a fragment.
 */
export const SANITY = { minLines: 4, minAligned: 0.6, minPlaced: 0.8 }

/** Why the solo `info` (lyricsFirstSolo's) fails SANITY, or null when it passes. */
export function soloProblem(info, bars = SANITY) {
  if (!info || !info.lines) return 'no lyric lines to align'
  if (info.lines < bars.minLines) return `only ${info.lines} lyric lines`
  if (info.aligned / info.lines < bars.minAligned) return `aligned ${info.aligned} of ${info.lines} lines (< ${Math.round(bars.minAligned * 100)}%)`
  if (!info.syllables || info.placedSyllables / info.syllables < bars.minPlaced) return `placed ${info.placedSyllables ?? 0} of ${info.syllables} syllables (< ${Math.round(bars.minPlaced * 100)}%)`
  if (!info.notes) return 'no notes'
  return null
}

/** Whether LRCLIB's track (`lrcDuration` s) is this recording (`seconds` s long). */
export const sameRecording = (lrcDuration, seconds) => Number.isFinite(lrcDuration) && Math.abs(lrcDuration - seconds) <= DURATION_MATCH

/** Line windows [{ text, from, to }] from LRCLIB synced lines ([{ time, text }]) shifted by `offset`; `end` the audio's length. */
export function syncedWindows(synced, offset, end) {
  const out = []
  synced.forEach((l, i) => {
    if (!lineWords(l.text).length) return
    const next = synced.slice(i + 1).find((x) => x.time > l.time)
    const from = Math.max(0, l.time + offset - 0.6)
    const to = Math.min(end, next ? next.time + offset + 0.2 : l.time + offset + 10)
    out.push({ text: l.text, from, to })
  })
  return out
}

/** Syllable start times of `word` ({ text, syllables }) from its letters' spans (alignSpan's `chars`). */
function syllableStarts(word, chars) {
  const starts = []
  let k = 0
  for (const piece of word.syllables) {
    const n = alignLetters(piece).length
    starts.push(chars[Math.min(k, chars.length - 1)]?.[0] ?? null)
    k += n
  }
  return starts
}

/** A window's syllables spread over its voiced onsets (or evenly, with none): the fallback for a line the aligner can't place. */
function spread(words, from, to, voiced, hop) {
  const onsets = []
  for (let t = Math.ceil(from / hop); t < Math.min(voiced.length, to / hop); t += 1) if (voiced[t] && !voiced[t - 1]) onsets.push(t * hop)
  const count = words.reduce((s, w) => s + w.syllables.length, 0)
  const times = []
  if (onsets.length >= count) {
    for (let i = 0; i < count; i += 1) times.push(onsets[Math.floor((i * onsets.length) / count)])
  } else {
    const a = onsets[0] ?? from
    for (let i = 0; i < count; i += 1) times.push(a + ((to - a) * i) / count)
  }
  return times
}

/**
 * The solo from the lyrics: { notes (Basic Pitch shape), words (placeLyrics'
 * with `syllables`), info }. `vocals`: the separated singer, mono 16 kHz.
 * `f0`: trackPitch's (with `db`, loudness's). `synced`: LRCLIB's lines or
 * null; `lrcDuration` its track length; `sung`: [{ text, start, end }]
 * from the lookup aligner (the fallback windows). `period`: the beat (s).
 * `emissionsFile`: where to keep the aligner's emissions between runs.
 */
export async function lyricsFirstSolo(vocals, f0, { synced = null, lrcDuration = null, sung = null, dpWords = null, period = 0.5, runtime, cacheDir, emissionsFile = null }) {
  const seconds = vocals.length / 16000
  const hop = f0.hop ?? 0.01
  const voiced = voicedFrames(f0)
  const info = { windows: null, offset: null, lines: 0, aligned: 0, spread: 0, syllables: 0, notes: 0, score: null }
  let windows = null
  if (synced?.length && sameRecording(lrcDuration, seconds)) {
    const offset = lrcOffset(synced.filter((l) => lineWords(l.text).length).map((l) => l.time), voiced, { hop })
    windows = syncedWindows(synced, offset, seconds)
    Object.assign(info, { windows: 'synced', offset })
  } else if (sung?.length) {
    windows = sung.map((l) => ({ text: l.text, from: Math.max(0, l.start - 0.5), to: Math.min(seconds, l.end + 0.5) }))
    info.windows = 'sung'
  }
  if (!windows?.length) return null

  let em = null
  if (emissionsFile && existsSync(emissionsFile)) {
    const raw = readFileSync(emissionsFile)
    const meta = JSON.parse(readFileSync(`${emissionsFile}.json`, 'utf8'))
    const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
    em = { perFrame: meta.perFrame, logp: Array.from({ length: meta.T }, (_, t) => all.subarray(t * meta.V, (t + 1) * meta.V)) }
  } else {
    const t = Date.now()
    em = await emissionsFor(vocals, { runtime, cacheDir })
    info.emissionsMs = Date.now() - t
    if (emissionsFile && em.logp.length) {
      const V = em.logp[0].length
      const all = new Float32Array(em.logp.length * V)
      em.logp.forEach((row, t2) => all.set(row, t2 * V))
      writeFileSync(emissionsFile, Buffer.from(all.buffer))
      writeFileSync(`${emissionsFile}.json`, JSON.stringify({ T: em.logp.length, V, perFrame: em.perFrame }))
    }
  }

  const syl = []
  const wordList = []
  const scores = []
  for (const win of windows) {
    const words = lineWords(win.text)
    if (!words.length) continue
    info.lines += 1
    const { words: got, score } = alignSpan(em, words.map((w) => w.text), win.from, win.to)
    ;(info.lineScores ??= []).push(Number(score.toFixed(2)))
    let times
    const dp = info.windows === 'sung' && score < TRUST_SUNG && dpWords ? dpWords.filter((w) => w.start >= win.from + 0.45 && w.start <= win.to - 0.45) : null
    if (dp?.length) {
      // The lookup aligner's words for this line, as it placed them (its syllables on its notes).
      info.kept = (info.kept ?? 0) + 1
      for (const w of dp) {
        const index = wordList.length
        wordList.push({ text: w.text })
        for (const sy of w.syllables) syl.push({ text: sy.text, word: index, start: sy.start })
      }
      syl.at(-1).lineEnd = win.to
      continue
    }
    if (score >= MIN_SCORE && got.every((w) => w.chars.length || !alignLetters(w.text))) {
      info.aligned += 1
      scores.push(score)
      times = []
      words.forEach((w, i) => {
        const starts = got[i].chars.length ? syllableStarts(w, got[i].chars) : w.syllables.map(() => null)
        times.push(...starts)
      })
      // A word with no letter the model knows (a number): between its neighbours.
      times = times.map((x, i) => x ?? times.slice(0, i).reverse().find((y) => y !== null) ?? win.from)
    } else {
      info.spread += 1
      times = spread(words, win.from, win.to, voiced, hop)
    }
    let k = 0
    words.forEach((w) => {
      const index = wordList.length
      wordList.push({ text: w.text })
      w.syllables.forEach((text) => {
        syl.push({ text, word: index, start: times[k++] })
      })
    })
    syl.at(-1).lineEnd = win.to
  }
  syl.sort((a, b) => a.start - b.start || a.word - b.word)
  info.syllables = syl.length

  // The song's scale from the singing inside the windows.
  const midis = []
  for (const win of windows) for (let t = Math.round(win.from / hop); t < Math.min(voiced.length, win.to / hop); t += 1) if (voiced[t] && f0.hz[t] > 0) midis.push(69 + 12 * Math.log2(f0.hz[t] / 440))
  const scale = scaleOf(midis)
  const { notes, syllables } = syllableNotes(syl, f0, { scale, voiced, minGap: Math.max(0.1, (period / 4) * 1.1) })
  const words = []
  for (const s of syllables) {
    const last = words.at(-1)
    if (last && last.index === s.word) last.syllables.push({ text: s.text, start: s.start })
    else words.push({ index: s.word, text: wordList[s.word].text, start: s.start, syllables: [{ text: s.text, start: s.start }] })
  }
  // A word ends where the next one starts (or its last syllable's note ends).
  const noteEnd = (t) => {
    const n = notes.filter((x) => x.startTimeSeconds >= t - 1e-6).at(0)
    return n ? n.startTimeSeconds + n.durationSeconds : t + 0.3
  }
  words.forEach((w, i) => {
    w.end = words[i + 1] ? Math.min(words[i + 1].start, noteEnd(w.syllables.at(-1).start) + 0.01) : noteEnd(w.syllables.at(-1).start)
    delete w.index
  })
  Object.assign(info, { notes: notes.length, placedSyllables: syllables.length, guessedPitch: syllables.filter((x) => x.guessed).length, scale: scale.tonic, score: scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)) : null })
  return { notes, words, info }
}
