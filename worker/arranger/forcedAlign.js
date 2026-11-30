import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Forced alignment of KNOWN lyrics to the separated vocals, for the
 * arranger's lyrics (worker/arranger/README.md): every word of the published
 * lyrics gets a time and each of its letters one, so each syllable can go
 * on the note it is sung on. Used by the lyrics-first solo
 * (lyricsFirst.js, ARRANGER_SOLO=lyrics), off by default.
 *
 * The model is MMS's forced-alignment wav2vec2 (Pratap et al. 2023,
 * "Scaling Speech Technology to 1,000+ Languages"), the one
 * ctc-forced-aligner uses, as onnx-community's ONNX export
 * (huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX,
 * pinned below). Its weights are licensed CC BY-NC 4.0: fine for this
 * student project, not for a commercial product. It runs on ONNX Runtime
 * (the worker's onnxruntime-node), so it needs no Python, no PyTorch and
 * no AVX. MMS_ALIGN_MODEL picks the file: int8 (317 MB, default) or fp32
 * (1.26 GB, `model`).
 *
 * The method is ctc-forced-aligner's (github.com/MahmoudAshraf97/
 * ctc-forced-aligner): emissions in 30 s windows with 2 s of context either
 * side, each window normalised as the model's feature extractor does, then
 * one Viterbi CTC alignment of the whole song's letters over the whole
 * song.
 */

const REVISION = '2100fb247d8e43962eef24491597fbeb8b469531'
const MODEL_URL = (file) => `https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/${REVISION}/onnx/${file}.onnx`
const RATE = 16000
const WINDOW = 30 * RATE
const CONTEXT = 2 * RATE
const FPS = 50 // wav2vec2's 20 ms frames
// The model's letters (its vocab.json): blank 0, a–z and the apostrophe.
const VOCAB = { a: 4, i: 5, e: 6, n: 7, o: 8, u: 9, t: 10, s: 11, r: 12, m: 13, k: 14, l: 15, d: 16, g: 17, h: 18, y: 19, b: 20, p: 21, w: 22, c: 23, v: 24, j: 25, z: 26, f: 27, "'": 28, q: 29, x: 30 }
const BLANK = 0

/** The letters of `word` the model knows (lower case; anything else dropped). */
export const alignLetters = (word) => [...word.toLowerCase().replace(/’/g, "'")].filter((ch) => ch in VOCAB).join('')

/** The model file in `cacheDir`, downloaded the first time. */
async function modelFile(cacheDir, which) {
  mkdirSync(cacheDir, { recursive: true })
  const file = join(cacheDir, `mms-fa-${which}.onnx`)
  if (!existsSync(file)) {
    console.log(`[align] downloading the MMS aligner (${which}) …`)
    const response = await fetch(MODEL_URL(which))
    if (!response.ok) throw new Error(`MMS aligner download: HTTP ${response.status}`)
    writeFileSync(`${file}.part`, Buffer.from(await response.arrayBuffer()))
    renameSync(`${file}.part`, file)
  }
  return file
}

let session = null

/** The aligner's model file in `cacheDir` (downloaded the first time, pinned revision): for warming the cache at start-up. */
export const alignerFile = (cacheDir, which = process.env.MMS_ALIGN_MODEL || 'model_uint8') => modelFile(cacheDir, which)

/** The ONNX Runtime session (made once): `runtime` is onnxruntime-node (or -web). */
async function load(runtime, cacheDir, which = process.env.MMS_ALIGN_MODEL || 'model_uint8') {
  if (!session) session = await runtime.InferenceSession.create(await modelFile(cacheDir, which), { executionProviders: ['cpu'] })
  return session
}

/** Log-probabilities [T][V] (one Float32Array a frame) for `audio` (mono 16 kHz). */
async function emissions(runtime, sess, audio) {
  // A clip shorter than a window (one lyric line) is one window of its own length.
  const size = Math.min(WINDOW, Math.max(RATE, Math.ceil(audio.length / 320) * 320))
  const windows = Math.max(1, Math.ceil(audio.length / size))
  const frames = []
  for (let w = 0; w < windows; w += 1) {
    // The window and its context, zero-padded at the song's ends, then normalised (zero mean, unit variance).
    const input = new Float32Array(size + 2 * CONTEXT)
    const from = w * size - CONTEXT
    for (let i = 0; i < input.length; i += 1) {
      const k = from + i
      input[i] = k >= 0 && k < audio.length ? audio[k] : 0
    }
    // Statistics over the real audio only (a short clip, e.g. one lyric line, is mostly padding), the padding left at 0.
    const lo = Math.max(0, -from)
    const hi = Math.min(input.length, audio.length - from)
    const n = Math.max(1, hi - lo)
    let mean = 0
    for (let i = lo; i < hi; i += 1) mean += input[i]
    mean /= n
    let variance = 0
    for (let i = lo; i < hi; i += 1) variance += (input[i] - mean) ** 2
    const scale = 1 / Math.sqrt(variance / n + 1e-7)
    for (let i = 0; i < input.length; i += 1) input[i] = i >= lo && i < hi ? (input[i] - mean) * scale : 0
    const out = await sess.run({ input_values: new runtime.Tensor('float32', input, [1, input.length]) })
    const logits = out.logits
    const [, T, V] = logits.dims
    const data = logits.data
    // Keep the window itself: its context's frames off both sides.
    const c = (CONTEXT / RATE) * FPS
    for (let t = c; t < T - c + 1 && t < T; t += 1) {
      const row = data.subarray(t * V, (t + 1) * V)
      let max = -Infinity
      for (const x of row) if (x > max) max = x
      let sum = 0
      for (const x of row) sum += Math.exp(x - max)
      const lse = max + Math.log(sum)
      const lp = new Float32Array(V)
      for (let v = 0; v < V; v += 1) lp[v] = row[v] - lse
      frames.push(lp)
    }
  }
  // The padding after the song's end.
  const keep = Math.min(frames.length, Math.round((audio.length / RATE) * FPS))
  return frames.slice(0, keep)
}

/**
 * Viterbi CTC forced alignment of `tokens` (label ids) over `logp` ([T][V]):
 * each token's [first frame, last frame + 1], or null when the song is too
 * short for the text.
 */
export function ctcAlign(logp, tokens, blank = BLANK) {
  const T = logp.length
  const S = 2 * tokens.length + 1 // blank, token, blank, …, blank
  if (!tokens.length || T < tokens.length) return null
  const label = (s) => (s % 2 === 0 ? blank : tokens[(s - 1) >> 1])
  let prev = new Float64Array(S).fill(-Infinity)
  let cur = new Float64Array(S)
  const back = new Uint8Array(T * S) // 0 stay, 1 from s-1, 2 from s-2
  prev[0] = logp[0][blank]
  prev[1] = logp[0][tokens[0]]
  for (let t = 1; t < T; t += 1) {
    const lp = logp[t]
    // Only states that can still reach the end, and that can be reached by now.
    const lo = Math.max(0, S - 2 * (T - t))
    const hi = Math.min(S - 1, 2 * t + 1)
    cur.fill(-Infinity)
    for (let s = lo; s <= hi; s += 1) {
      let best = prev[s]
      let from = 0
      if (s >= 1 && prev[s - 1] > best) {
        best = prev[s - 1]
        from = 1
      }
      if (s >= 2 && s % 2 === 1 && label(s) !== label(s - 2) && prev[s - 2] > best) {
        best = prev[s - 2]
        from = 2
      }
      cur[s] = best + lp[label(s)]
      back[t * S + s] = from
    }
    ;[prev, cur] = [cur, prev]
  }
  let s = prev[S - 1] >= prev[S - 2] ? S - 1 : S - 2
  if (!Number.isFinite(prev[s])) return null
  const spans = tokens.map(() => [Infinity, -Infinity])
  for (let t = T - 1; t >= 0; t -= 1) {
    if (s % 2 === 1) {
      const k = (s - 1) >> 1
      spans[k][0] = Math.min(spans[k][0], t)
      spans[k][1] = Math.max(spans[k][1], t + 1)
    }
    if (t > 0) s -= back[t * S + s]
  }
  return spans
}

/**
 * The model's per-frame log-probabilities for `audio` (mono 16 kHz), once
 * for a whole song, so many short spans (one lyric line each) can be
 * aligned against it with alignSpan: { logp ([T][V]), perFrame (s) }.
 * (Added on exp/arranger-melody for the lyrics-first solo; the rest of
 * this file is the copy from exp/arranger-lyric-align.)
 */
export async function emissionsFor(audio, { runtime, cacheDir }) {
  const sess = await load(runtime, cacheDir)
  const logp = await emissions(runtime, sess, audio)
  return { logp, perFrame: audio.length / RATE / Math.max(1, logp.length) }
}

/**
 * `words` (strings) aligned inside [from, to) seconds of a song whose
 * emissions are `logp` (emissionsFor's): as alignKnownWords' output, plus
 * `score`, the mean log-probability of the letters' best frames (near 0:
 * clearly heard; below about −5: the words are probably not there).
 */
export function alignSpan({ logp, perFrame }, words, from, to) {
  const a = Math.max(0, Math.floor(from / perFrame))
  const b = Math.min(logp.length, Math.ceil(to / perFrame))
  const letters = words.map(alignLetters)
  const tokens = letters.flatMap((l) => [...l].map((ch) => VOCAB[ch]))
  const slice = logp.slice(a, b)
  const spans = ctcAlign(slice, tokens)
  let score = 0
  if (spans) {
    spans.forEach(([f, g], k) => {
      let best = -Infinity
      for (let t = f; t < g; t += 1) best = Math.max(best, slice[t][tokens[k]])
      score += best
    })
    score /= Math.max(1, spans.length)
  }
  let k = 0
  const out = words.map((text, i) => {
    const chars = [...letters[i]].map(() => {
      const sp = spans?.[k++]
      return sp ? [(a + sp[0]) * perFrame, (a + sp[1]) * perFrame] : null
    })
    const ok = chars.length && chars.every(Boolean)
    return { text, letters: letters[i], start: ok ? chars[0][0] : null, end: ok ? chars.at(-1)[1] : null, chars: ok ? chars : [] }
  })
  return { words: out, score: spans ? score : -Infinity }
}

/**
 * `words` (strings, in sung order) aligned to `audio` (mono 16 kHz):
 * [{ text, letters, start, end, chars: [[start, end]] }] in seconds, one
 * `chars` entry per letter of `letters` (start null for a word with no
 * letter the model knows). `runtime`: onnxruntime-node.
 */
export async function alignKnownWords(audio, words, { runtime, cacheDir }) {
  const sess = await load(runtime, cacheDir)
  const logp = await emissions(runtime, sess, audio)
  const letters = words.map(alignLetters)
  const tokens = letters.flatMap((l) => [...l].map((ch) => VOCAB[ch]))
  const spans = ctcAlign(logp, tokens)
  const perFrame = audio.length / RATE / logp.length
  let k = 0
  return words.map((text, i) => {
    const chars = [...letters[i]].map(() => {
      const sp = spans?.[k++]
      return sp ? [sp[0] * perFrame, sp[1] * perFrame] : null
    })
    const ok = chars.length && chars.every(Boolean)
    return { text, letters: letters[i], start: ok ? chars[0][0] : null, end: ok ? chars.at(-1)[1] : null, chars: ok ? chars : [] }
  })
}
