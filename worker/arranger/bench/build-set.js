import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { matchChord, parseChord, label } from './lib/chords.js'
import { readMusicXml } from './lib/musicxml.js'
import { singVoice } from './lib/synth.js'
import { readAudio, rms, writeWav } from './lib/wav.js'
import { REAL, SYNTH, repoFile } from './songs.js'

/**
 * Builds the bench's test set into bench/data/ (git-ignored; deterministic):
 *   data/synth/<id>/{mix.wav, vocal.wav, accomp.wav, truth.json, accomp.mid}
 *   data/real/<id>/mix.<ext> (downloaded once, sha256-checked)
 *   data/manifest.json
 *   npm run bench:build [-- --only id,id]
 * Needs ffmpeg and fluidsynth on the PATH (brew install fluid-synth), and
 * `npm --prefix app ci` (for @tonejs/midi and the SONiVOX GM soundfont that
 * alphaTab ships; BENCH_SOUNDFONT=<file.sf2> to use another).
 */

const appRequire = createRequire(repoFile('app/package.json'))
const { Midi } = appRequire('@tonejs/midi')
const HERE = new URL('./', import.meta.url).pathname
const DATA = join(HERE, 'data')
const RATE = 44100
const SOUNDFONT = process.env.BENCH_SOUNDFONT || repoFile('app/node_modules/@coderline/alphatab/dist/soundfont/sonivox.sf2').pathname
const FLUIDSYNTH = process.env.FLUIDSYNTH || 'fluidsynth'
const LEAD_IN = 0.5 // seconds of silence before the music

const args = process.argv.slice(2)
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null

function rng(seed) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

// ── Scores → a timeline in quarter notes ─────────────────────────────────

/** Bar-by-bar chord strings ('C G@2') → [{ start, root, kind } | { start, root: null }] in quarters. */
function chordsFromSpec(spec, measures) {
  const out = []
  measures.forEach((m, i) => {
    const bar = spec[i] ?? spec.at(-1)
    for (const token of bar.split(/\s+/)) {
      const [name, at = '0'] = token.split('@')
      const c = parseChord(name)
      out.push({ start: m.start + Number(at), ...(c ?? { root: null, kind: null }) })
    }
  })
  return out
}

/**
 * Generated melody over a chord timeline (quarters): a rhythm pattern per
 * bar, chord tones on strong beats moving by small steps, scale steps
 * between, a held note and a breath every fourth bar. Seeded.
 */
function generateMelody(chords, measures, { seed, key, beatQuarters }) {
  const random = rng(seed)
  const scale = (key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map((i) => (key.tonic + i) % 12)
  const chordAt = (q) => [...chords].reverse().find((c) => c.start <= q + 1e-6)
  const tonesOf = (c) => {
    if (!c || c.root === null) return scale
    const iv = c.kind === 'min' ? [0, 3, 7] : c.kind === 'dim' ? [0, 3, 6] : [0, 4, 7]
    return iv.map((i) => (c.root + i) % 12)
  }
  const nearest = (from, pcs, low = 60, high = 76) => {
    let best = null
    for (let p = low; p <= high; p += 1) if (pcs.includes(p % 12) && (best === null || Math.abs(p - from) < Math.abs(best - from) || (Math.abs(p - from) === Math.abs(best - from) && random() < 0.5))) best = p
    return best
  }
  const PATTERNS = {
    4: [[1, 1, 1, 1], [1.5, 0.5, 2], [0.5, 0.5, 1, 2], [2, 1, 1], [1, 1, 2], [1, 0.5, 0.5, 1, 1], [1.5, 0.5, 1, 1]],
    3: [[1, 1, 1], [2, 1], [1.5, 0.5, 1], [1, 0.5, 0.5, 1]],
    '6/8': [[1, 0.5, 1, 0.5], [1.5, 1, 0.5], [0.5, 0.5, 0.5, 1.5], [1, 0.5, 1.5]],
  }
  let pitch = 67
  const notes = []
  measures.forEach((m, i) => {
    const kind = beatQuarters === 1.5 ? '6/8' : m.length
    const patterns = PATTERNS[kind] ?? PATTERNS[4]
    const phraseEnd = i % 4 === 3
    const pattern = phraseEnd ? [m.length * 0.5, m.length * 0.5] : patterns[Math.floor(random() * patterns.length)]
    let q = m.start
    pattern.forEach((len, j) => {
      const strong = Math.abs((q - m.start) % beatQuarters) < 1e-6
      if (phraseEnd && j === 1) {
        q += len // a breath
        return
      }
      const target = strong ? tonesOf(chordAt(q)) : scale
      const step = strong ? 0 : random() < 0.5 ? 2 : -2
      let next = nearest(pitch + step + (random() < 0.15 ? (random() < 0.5 ? 5 : -5) : 0), target)
      if (next === pitch && random() < 0.6) next = nearest(pitch + (random() < 0.5 ? 3 : -3), target)
      pitch = next
      notes.push({ start: q, end: q + len, midi: pitch })
      q += len
    })
  })
  return notes
}

/** A score-based song → { meter, beatQuarters, measures, melody, chords } in quarters, repeated, with intro/outro. */
function scoreSong(spec) {
  const xml = readFileSync(repoFile(spec.source.path), 'utf8')
  const score = readMusicXml(xml)
  const beats = score.beats
  const compound = score.beatType === 8 && beats % 3 === 0
  const beatQuarters = compound ? 1.5 : 4 / score.beatType
  const barLen = (beats * 4) / score.beatType
  const pickup = score.measures[0].length < barLen - 1e-6 ? score.measures[0] : null
  const period = score.measures.reduce((s, m) => s + (m === pickup ? 0 : m.length), 0)
  const transpose = spec.transpose ?? 0
  const baseChords =
    spec.source.kind === 'harmony'
      ? score.harmonies.map((h) => ({ start: h.start, root: h.root, kind: h.kind }))
      : chordsFromSpec(spec.chords, score.measures)
  const baseMelody =
    spec.source.kind === 'harmony'
      ? null
      : score.parts[0].notes.map((n) => ({ start: n.start, end: n.end, midi: n.midi }))
  const INTRO = 2 // bars
  const reps = spec.repeat ?? 1
  const first = pickup ? pickup.length : 0 // where bar 1 starts in the score
  const shift = INTRO * barLen - first // score quarters → song quarters (bar 1 of the music at INTRO bars)
  const measures = []
  const chords = []
  let melody = []
  for (let k = 0; k < reps; k += 1) {
    const off = shift + k * period
    for (const m of score.measures) if (m !== pickup) measures.push({ start: m.start + off, length: m.length })
    for (const c of baseChords) {
      if (pickup && c.start < first - 1e-6) {
        if (k === 0 && c.root !== null) chords.push({ ...c, start: c.start + off })
        continue
      }
      chords.push({ ...c, start: c.start + off })
    }
    if (baseMelody) {
      for (const n of baseMelody) {
        if (pickup && n.start < first - 1e-6 && k === 0) melody.push({ ...n, start: n.start + off, end: n.end + off })
        else if (pickup && n.start < first - 1e-6) melody.push({ ...n, start: n.start + off, end: n.end + off }) // the pickup again, over the end of the previous verse
        else melody.push({ ...n, start: n.start + off, end: n.end + off })
      }
    }
  }
  // Intro: INTRO bars of the first sounding chord; outro: one bar of the last.
  const firstChord = chords.find((c) => c.root !== null)
  const intro = Array.from({ length: INTRO }, (_, i) => ({ start: i * barLen, length: barLen }))
  const end = measures.at(-1).start + measures.at(-1).length
  measures.unshift(...intro)
  measures.push({ start: end, length: barLen })
  chords.unshift({ ...firstChord, start: 0 })
  chords.push({ ...chords.filter((c) => c.root !== null).at(-1), start: end })
  // Chord 'N' entries (the pickup bar) inside the intro would silence it: drop them.
  const cleaned = chords.filter((c, i) => !(c.root === null && c.start < INTRO * barLen)).sort((a, b) => a.start - b.start)
  if (!baseMelody) {
    const music = measures.slice(INTRO, -1)
    melody = generateMelody(cleaned, music, { seed: spec.seed ?? 1, key: spec.key, beatQuarters })
  }
  melody.sort((a, b) => a.start - b.start)
  // One note at a time: a note ends where the next begins.
  melody = melody.filter((n, i) => !(melody[i + 1] && melody[i + 1].start <= n.start + 1e-6))
  melody.forEach((n, i) => {
    if (melody[i + 1] && n.end > melody[i + 1].start) n.end = melody[i + 1].start
  })
  const t = (c) => (c.root === null ? c : { ...c, root: (c.root + transpose + 12) % 12 })
  return {
    meter: `${beats}/${score.beatType}`,
    beatsPerBar: compound ? beats / 3 : beats,
    beatQuarters,
    measures,
    melody: melody.map((n) => ({ ...n, midi: n.midi + transpose })),
    chords: cleaned.map(t),
    end: end + barLen,
  }
}

// ── Accompaniment ────────────────────────────────────────────────────────

const STYLE = {
  folk: { comp: 25, bass: 32, drums: false, vocalDb: 1 },
  arpeggio: { comp: 24, bass: 32, drums: false, vocalDb: 1 },
  piano: { comp: 0, bass: 33, drums: true, vocalDb: 0 },
  pop: { comp: 4, bass: 38, drums: true, vocalDb: -1 },
  rock: { comp: 30, bass: 34, drums: true, vocalDb: -3 },
  strings: { comp: 48, bass: 32, drums: false, vocalDb: 0 },
}

const chordPcs = (c) => {
  const iv = { maj: [0, 4, 7], min: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], dim: [0, 3, 6], sus4: [0, 5, 7], sus2: [0, 2, 7] }[c.kind] ?? [0, 4, 7]
  return iv.map((i) => (c.root + i) % 12)
}
const closeVoicing = (c, low = 52, high = 70) => {
  const out = []
  for (let p = low; p <= high && out.length < 4; p += 1) if (chordPcs(c).includes(p % 12)) out.push(p)
  return out.slice(0, 3)
}
const bassNote = (c) => {
  let p = 36 + ((c.root - 0 + 12) % 12)
  if (p < 40) p += 12
  return p
}

/** Accompaniment MIDI (tracks for comp, bass, drums) for a score song, times in seconds via `sec(q)`. */
function accompaniment(song, style, sec) {
  const midi = new Midi()
  const s = STYLE[style]
  const comp = midi.addTrack()
  comp.channel = 0
  comp.instrument.number = s.comp
  const bass = midi.addTrack()
  bass.channel = 1
  bass.instrument.number = s.bass
  const drums = midi.addTrack()
  drums.channel = 9
  const add = (track, q0, q1, pitch, vel) => track.addNote({ midi: pitch, time: sec(q0), duration: Math.max(0.05, sec(q1) - sec(q0) - 0.02), velocity: vel })
  const chordAt = (q) => [...song.chords].reverse().find((c) => c.start <= q + 1e-6)
  for (const m of song.measures) {
    const beats = Math.round(m.length / song.beatQuarters)
    for (let b = 0; b < beats; b += 1) {
      const q = m.start + b * song.beatQuarters
      const c = chordAt(q)
      const qEnd = q + song.beatQuarters
      if (s.drums) {
        const backbeat = beats === 4 ? b % 2 === 1 : b === beats - 1
        add(drums, q, q + 0.25, backbeat ? 38 : 36, backbeat ? 0.75 : 0.85)
        if (style === 'rock' && !backbeat) add(drums, q + 0.5, q + 0.75, 36, 0.6)
        add(drums, q, q + 0.25, 42, 0.45)
        add(drums, q + song.beatQuarters / 2, q + song.beatQuarters / 2 + 0.25, 42, 0.35)
        if (style === 'rock' && b === 0 && song.measures.indexOf(m) % 4 === 0) add(drums, q, q + 1, 49, 0.6)
      }
      if (!c || c.root === null) continue
      const v = closeVoicing(c)
      const root = bassNote(c)
      if (style === 'folk' || style === 'arpeggio' || style === 'strings') {
        if (style === 'strings') {
          if (b === 0 || chordAt(q - 0.01) !== c) for (const p of v) add(comp, q, Math.min(m.start + m.length, nextChange(song, q)), p, 0.55)
        } else {
          const arp = [root + 12, ...v, v[1] ?? v[0]]
          const steps = Math.round(song.beatQuarters / 0.5)
          for (let k = 0; k < steps; k += 1) add(comp, q + k * 0.5, q + k * 0.5 + 0.9, arp[(b * steps + k) % arp.length], 0.6)
        }
        if (b === 0 || chordAt(q - 0.01) !== c) add(bass, q, Math.min(m.start + m.length, nextChange(song, q)), root, 0.75)
      } else if (style === 'piano') {
        for (const p of v) add(comp, q, qEnd - 0.05, p, 0.55)
        if (b % 2 === 0) add(bass, q, q + 2 * song.beatQuarters, root, 0.75)
      } else if (style === 'pop') {
        if (b % 2 === 0) for (const p of v) add(comp, q, q + 1.4, p, 0.6)
        else for (const p of v) add(comp, q + 0.5, q + 1, p, 0.5)
        add(bass, q, q + 0.45, root, 0.8)
        add(bass, q + 0.5, q + 0.95, b === 3 ? root + 7 : root, 0.65)
      } else if (style === 'rock') {
        const power = [root + 12, root + 19, root + 24, ...v.filter((p) => p > root + 24 - 12)]
        for (let k = 0; k < 2; k += 1) for (const p of power.slice(0, 4)) add(comp, q + k * 0.5, q + k * 0.5 + 0.45, p, 0.7)
        for (let k = 0; k < 2; k += 1) add(bass, q + k * 0.5, q + k * 0.5 + 0.45, root, 0.85)
      }
    }
  }
  return midi
}
const nextChange = (song, q) => song.chords.find((c) => c.start > q + 1e-6)?.start ?? song.end

// ── MIDI-based songs ─────────────────────────────────────────────────────

/** A full-arrangement MIDI → { melody, chords, beats, downbeats, accompaniment Midi } in seconds. */
function midiSong(spec) {
  const src = new Midi(readFileSync(repoFile(spec.source.path)))
  const max = spec.maxSeconds ?? Infinity
  const ppq = src.header.ppq
  const beatsPerBar = src.header.timeSignatures[0]?.timeSignature[0] ?? 4
  const lastTick = src.header.secondsToTicks(Math.min(max, src.duration))
  const beats = []
  for (let t = 0; t <= lastTick; t += ppq) beats.push(src.header.ticksToSeconds(t))
  const within = (n) => n.time < max - 0.05
  const melody = src.tracks[spec.source.melodyTrack].notes.filter(within).map((n) => ({ start: n.time, end: Math.min(max, n.time + n.duration), midi: n.midi }))
  // Chords per half bar from every voice (melody included), the bass track's lowest note as the bass.
  const voices = [spec.source.melodyTrack, ...spec.source.accompaniment].flatMap((i) => src.tracks[i].notes.filter(within).map((n) => ({ time: n.time, duration: n.duration, midi: n.midi, track: i })))
  const chords = []
  for (let b = 0; b + 1 < beats.length; b += 2) {
    const [t0, t1] = [beats[b], beats[Math.min(b + 2, beats.length - 1)]]
    const w = new Array(12).fill(0)
    let bass = null
    let bassPitch = Infinity
    for (const n of voices) {
      const o = Math.min(t1, n.time + n.duration) - Math.max(t0, n.time)
      if (o <= 0) continue
      w[n.midi % 12] += o
      if (n.track === spec.source.bassTrack && n.midi < bassPitch) {
        bassPitch = n.midi
        bass = n.midi % 12
      }
    }
    const c = matchChord(w, bass)
    chords.push({ start: t0, ...(c ?? { root: null, kind: null }) })
  }
  const acc = new Midi()
  spec.source.accompaniment.forEach((i, k) => {
    const tr = acc.addTrack()
    tr.channel = k
    const isBass = i === spec.source.bassTrack
    tr.instrument.number = isBass ? 32 : 48
    for (const n of src.tracks[i].notes.filter(within)) tr.addNote({ midi: n.midi - (isBass ? 12 : 0), time: n.time, duration: Math.min(n.duration, max - n.time), velocity: Math.min(0.8, n.velocity) })
  })
  return { meter: `${beatsPerBar}/4`, beatsPerBar, melody, chords, beats, downbeats: beats.filter((_, i) => i % beatsPerBar === 0), acc, duration: Math.min(max, src.duration) + 1 }
}

// ── Rendering ────────────────────────────────────────────────────────────

function render(midi, dir) {
  const midPath = join(dir, 'accomp.mid')
  const wavPath = join(dir, 'accomp.fluid.wav')
  writeFileSync(midPath, Buffer.from(midi.toArray()))
  const r = spawnSync(FLUIDSYNTH, ['-ni', '-q', '-g', '0.6', '-r', String(RATE), '-F', wavPath, SOUNDFONT, midPath], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`fluidsynth failed: ${r.stderr || r.error}`)
  return readAudio(wavPath, RATE)
}

const shiftSeconds = (list, by) => list.map((x) => (typeof x === 'number' ? x + by : { ...x, start: x.start + by, ...(x.end !== undefined ? { end: x.end + by } : {}) }))

function buildSynth(spec) {
  const dir = join(DATA, 'synth', spec.id)
  mkdirSync(dir, { recursive: true })
  let truth
  let acc
  if (spec.source.kind === 'midi') {
    const s = midiSong(spec)
    acc = render(s.acc, dir)
    truth = { meter: s.meter, beatsPerBar: s.beatsPerBar, melody: s.melody, chords: s.chords, beats: s.beats, downbeats: s.downbeats, duration: s.duration }
  } else {
    const song = scoreSong(spec)
    const spq = 60 / spec.bpm
    const sec = (q) => q * spq
    acc = render(accompaniment(song, spec.style, sec), dir)
    const beats = []
    const downbeats = []
    for (const m of song.measures) {
      downbeats.push(sec(m.start))
      for (let q = m.start; q < m.start + m.length - 1e-6; q += song.beatQuarters) beats.push(sec(q))
    }
    truth = {
      meter: song.meter,
      beatsPerBar: song.beatsPerBar,
      melody: song.melody.map((n) => ({ start: sec(n.start), end: sec(n.end), midi: n.midi })),
      chords: song.chords.map((c) => ({ start: sec(c.start), root: c.root, kind: c.kind })),
      beats,
      downbeats,
      duration: sec(song.end) + 1,
    }
  }
  // Chords as segments with ends; consecutive equal chords merged.
  const segs = []
  for (const c of truth.chords) {
    const last = segs.at(-1)
    if (last && last.root === c.root && last.kind === c.kind) continue
    if (last) last.end = c.start
    segs.push({ ...c })
  }
  segs.at(-1).end = truth.melody.at(-1).end + 2
  truth.chords = segs.filter((c) => c.end > c.start)
  // Everything starts LEAD_IN seconds into the file.
  truth.melody = shiftSeconds(truth.melody, LEAD_IN)
  truth.chords = shiftSeconds(truth.chords, LEAD_IN)
  truth.beats = shiftSeconds(truth.beats, LEAD_IN)
  truth.downbeats = shiftSeconds(truth.downbeats, LEAD_IN)
  const seconds = Math.max(truth.duration + LEAD_IN, acc.left.length / RATE + LEAD_IN)
  const n = Math.ceil(seconds * RATE)
  const vocal = singVoice(truth.melody, seconds, { rate: RATE, seed: spec.id.length * 7919 })
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const off = Math.round(LEAD_IN * RATE)
  for (let i = 0; i < acc.left.length && i + off < n; i += 1) {
    left[i + off] = acc.left[i]
    right[i + off] = acc.right[i]
  }
  const accMono = left.map((v, i) => 0.5 * (v + right[i]))
  const gain = (rms(accMono) / Math.max(1e-9, rms(vocal))) * 10 ** ((STYLE[spec.style]?.vocalDb ?? 0) / 20)
  const mixL = left.map((v, i) => v + gain * vocal[i])
  const mixR = right.map((v, i) => v + gain * vocal[i])
  let peak = 0
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(mixL[i]), Math.abs(mixR[i]))
  const norm = 0.89 / peak
  const scale = (x) => x.map((v) => v * norm)
  writeWav(join(dir, 'mix.wav'), [scale(mixL), scale(mixR)], RATE)
  writeWav(join(dir, 'vocal.wav'), [vocal.map((v) => v * gain * norm)], RATE)
  writeWav(join(dir, 'accomp.wav'), [scale(left), scale(right)], RATE)
  const out = {
    id: spec.id,
    title: spec.title,
    kind: 'synth',
    license: spec.license,
    source: spec.source.path,
    style: spec.style,
    key: spec.transpose ? { ...spec.key, tonic: (spec.key.tonic + spec.transpose) % 12 } : spec.key,
    ...truth,
    duration: seconds,
    chordLabels: truth.chords.map((c) => `${c.start.toFixed(2)} ${label(c)}`).join(' | '),
  }
  writeFileSync(join(dir, 'truth.json'), JSON.stringify(out, null, 1))
  return { id: spec.id, kind: 'synth', title: spec.title, audio: join('synth', spec.id, 'mix.wav'), truth: join('synth', spec.id, 'truth.json'), seconds }
}

async function buildReal(spec) {
  const dir = join(DATA, 'real', spec.id)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `mix.${spec.ext}`)
  if (!existsSync(file)) {
    console.log(`  downloading ${spec.url}`)
    let res
    for (let attempt = 1; ; attempt += 1) {
      res = await fetch(spec.url, { headers: { 'User-Agent': 'harmonic-arranger-bench/0.1 (university course project; contact via github.com/Harmonic-416)' } })
      if (res.ok || attempt >= 4 || (res.status !== 429 && res.status < 500)) break
      const wait = Number(res.headers.get('retry-after')) || 15 * attempt
      console.log(`  HTTP ${res.status}; retrying in ${wait} s`)
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
    if (!res.ok) throw new Error(`${spec.id}: HTTP ${res.status}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (spec.sha256 && sha !== spec.sha256) throw new Error(`${spec.id}: sha256 ${sha} ≠ ${spec.sha256}`)
  const seconds = readAudio(file, 8000).left.length / 8000
  writeFileSync(join(dir, 'source.json'), JSON.stringify({ ...spec, sha256: sha, seconds }, null, 1))
  return { id: spec.id, kind: 'real', title: spec.title, audio: join('real', spec.id, `mix.${spec.ext}`), truth: null, seconds, license: spec.license, url: spec.page, sha256: sha }
}

mkdirSync(DATA, { recursive: true })
const manifestPath = join(DATA, 'manifest.json')
const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).songs : []
const songs = []
for (const spec of SYNTH) {
  if (only && !only.has(spec.id)) continue
  console.log(`synth ${spec.id}`)
  songs.push(buildSynth(spec))
}
for (const spec of REAL) {
  if (only && !only.has(spec.id)) continue
  console.log(`real  ${spec.id}`)
  songs.push(await buildReal(spec))
}
const merged = [...previous.filter((p) => !songs.some((s) => s.id === p.id)), ...songs]
const order = [...SYNTH, ...REAL].map((s) => s.id)
merged.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
writeFileSync(manifestPath, JSON.stringify({ built: new Date().toISOString(), soundfont: SOUNDFONT, songs: merged }, null, 1))
for (const s of merged) console.log(`  ${s.id.padEnd(20)} ${s.kind}  ${s.seconds.toFixed(1)} s`)
