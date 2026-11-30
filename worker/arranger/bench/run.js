import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, execSync } from 'node:child_process'
import { label, matchChord } from './lib/chords.js'
import { readMusicXml } from './lib/musicxml.js'
import { beatMetrics, chordMetrics, keyScore, lyricMetrics, lyricTruth, mean, melodyMetrics, round, scoreMetrics } from './lib/metrics.js'
import { SYNTH, repoFile } from './songs.js'

/**
 * Runs an arranger (an adapter, bench/adapters/<name>.js) on the test set
 * and scores it:
 *   npm run bench -- [--adapter baseline] [--songs id,id] [--voicings solo_ttbb,ttbb,satb,tb]
 *                    [--out dir] [--reuse-analysis] [--analysis-from dir] [--synth-only]
 *                    [--adapter-path file.js] [--custom dir]
 * Writes <out>/results.json, <out>/summary.md and <out>/<song>.<voicing>.musicxml
 * (default out: bench/out/<adapter>). Build the set first: npm run bench:build.
 * --reuse-analysis: reuse the front end's saved analysis (<out>/analysis/)
 * when the adapter supports it, to iterate on the back end in seconds.
 * --analysis-from <dir>: reuse the analyses in <dir> instead (e.g. the
 * committed bench/results/baseline/analysis, so a back-end branch never
 * needs to run the models).
 * --custom <dir>: run the audio files in <dir> (<id>.m4a / .mp3 / .wav /
 * .flac / .ogg / .webm) instead of the test set: songs outside songs.js,
 * with no truth, so they get the score-side metrics only (no build needed).
 */

const HERE = new URL('./', import.meta.url).pathname
const args = process.argv.slice(2)
const opt = (name, fallback = null) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const flag = (name) => args.includes(`--${name}`)
const adapterName = opt('adapter', 'baseline')
const voicings = opt('voicings', 'solo_ttbb,ttbb,satb,tb').split(',')
const out = resolve(opt('out', join(HERE, 'out', adapterName)))
const wanted = opt('songs') ? new Set(opt('songs').split(',')) : null
const manifestPath = join(HERE, 'data', 'manifest.json')
/** --custom <dir>: its audio files as real songs without truth (title = id). */
function customSongs(dir) {
  return readdirSync(dir)
    .filter((f) => /\.(m4a|mp3|wav|flac|ogg|webm)$/i.test(f))
    .sort()
    .map((f) => {
      const audio = join(dir, f)
      const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio]).toString())
      return { id: f.replace(/\.[^.]+$/, ''), kind: 'real', title: f.replace(/\.[^.]+$/, ''), audio, seconds }
    })
}
if (!opt('custom') && !existsSync(manifestPath)) {
  console.error('No test set: run `npm run bench:build` first.')
  process.exit(2)
}
const manifest = opt('custom') ? { songs: customSongs(resolve(opt('custom'))) } : JSON.parse(readFileSync(manifestPath, 'utf8'))
const songs = manifest.songs.filter((s) => (!wanted || wanted.has(s.id)) && (!flag('synth-only') || s.kind === 'synth'))
mkdirSync(out, { recursive: true })

const adapterPath = opt('adapter-path') ? resolve(opt('adapter-path')) : join(HERE, 'adapters', `${adapterName}.js`)
const adapter = await import(adapterPath)
const cacheDir = process.env.CACHE_DIR || join(process.env.HOME, '.cache/harmonic-arranger')
let t0 = Date.now()
const ctx = await adapter.setup({ cacheDir })
const setupMs = Date.now() - t0

const moveChord = (c, by) => (c.root === null ? c : { ...c, root: (((c.root + by) % 12) + 12) % 12 })

/** The arrangement's tune and chord symbols, back in the recording's time and key. */
function written(score, output) {
  const { melodyPart, transpose, toSeconds } = output
  const back = -transpose
  const tune = score.parts[melodyPart] ?? score.parts[0]
  const melody = tune.notes.map((n) => ({ start: toSeconds(n.start), end: toSeconds(n.end), midi: n.midi + back, ...(n.lyric ? { lyric: n.lyric, syllabic: n.syllabic } : {}) }))
  const harm = [...score.harmonies].sort((a, b) => a.start - b.start)
  const end = Math.max(...score.parts.flatMap((p) => p.notes.map((n) => n.end)), 0)
  const chords = harm.map((h, i) => moveChord({ start: toSeconds(h.start), end: toSeconds(harm[i + 1]?.start ?? end), root: h.root, kind: h.kind }, back))
  // The harmony the parts actually sing, beat by beat: backing parts in full, the tune at half weight, the lowest sounding part as the bass.
  const sung = []
  const beat = 4 / score.beatType
  for (let q = 0; q < end; q += beat) {
    const w = new Array(12).fill(0)
    let bass = null
    let low = Infinity
    score.parts.forEach((p, i) => {
      for (const n of p.notes) {
        const o = Math.min(q + beat, n.end) - Math.max(q, n.start)
        if (o <= 0) continue
        w[(((n.midi + back) % 12) + 12) % 12] += o * (i === melodyPart ? 0.5 : 1)
        if (i !== melodyPart && n.midi < low) {
          low = n.midi
          bass = (((n.midi + back) % 12) + 12) % 12
        }
      }
    })
    const c = matchChord(w, bass)
    sung.push({ start: toSeconds(q), end: toSeconds(q + beat), ...(c ?? { root: null, kind: null }) })
  }
  return { melody, chords, sung }
}

/** The truth's sung syllables (a synthetic song made from a score with words), or null. */
function wordsTruth(song, truth) {
  const spec = SYNTH.find((s) => s.id === song.id)
  if (!spec || spec.source.kind !== 'musicxml' || !truth) return null
  return lyricTruth(readMusicXml(readFileSync(repoFile(spec.source.path), 'utf8')), truth, { transpose: spec.transpose ?? 0 })
}

const results = []
for (const song of songs) {
  const audioPath = resolve(join(HERE, 'data'), song.audio) // absolute for --custom songs
  // Truth: the synthetic songs' own, or a hand annotation in bench/truth/<id>.json (any of melody, chords, beats, key; times in seconds of the file).
  const annotation = join(HERE, 'truth', `${song.id}.json`)
  const truthFile = song.truth ? join(HERE, 'data', song.truth) : existsSync(annotation) ? annotation : null
  const truth = truthFile ? JSON.parse(readFileSync(truthFile, 'utf8')) : null
  const sylTruth = wordsTruth(song, truth)
  console.log(`\n▶ ${song.id} (${song.seconds.toFixed(0)} s)`)
  t0 = Date.now()
  let res
  try {
    res = await adapter.run(ctx, {
      audioPath,
      title: song.title,
      voicings,
      truthPath: song.truth ? truthFile : null,
      analysisFile: join(opt('analysis-from') ? resolve(opt('analysis-from')) : join(out, 'analysis'), `${song.id}.json`),
      reuseAnalysis: flag('reuse-analysis') || Boolean(opt('analysis-from')),
    })
  } catch (err) {
    console.error(`  failed: ${err.stack ?? err}`)
    results.push({ id: song.id, kind: song.kind, error: String(err.message ?? err) })
    continue
  }
  const wallMs = Date.now() - t0
  const entry = { id: song.id, kind: song.kind, seconds: round(song.seconds, 1), wallMs, rtf: round(wallMs / 1000 / song.seconds, 3), stages: res.stages, ...(res.info ? { info: res.info } : {}), voicings: {} }
  if (truth && res.diagnostics) {
    const d = res.diagnostics
    entry.frontEnd = {
      ...(d.melody && truth.melody ? { melody: melodyMetrics(truth.melody, d.melody) } : {}),
      ...(d.chords && truth.chords ? { chords: chordMetrics(truth.chords, d.chords) } : {}),
      ...(d.beats && truth.beats ? { beats: beatMetrics(truth.beats, d.beats) } : {}),
    }
  }
  for (const voicing of voicings) {
    const o = res.outputs[voicing]
    if (!o) continue
    const file = join(out, `${song.id}.${voicing}.musicxml`)
    writeFileSync(file, o.musicXml)
    const score = readMusicXml(o.musicXml)
    const v = { score: scoreMetrics(score, { melodyPart: o.melodyPart }), lyricsWritten: (score.parts[o.melodyPart] ?? score.parts[0]).notes.filter((n) => n.lyric).length }
    if (truth) {
      const w = written(score, o)
      if (truth.melody) v.melody = melodyMetrics(truth.melody, w.melody)
      if (truth.chords) v.chords = chordMetrics(truth.chords, w.chords)
      if (truth.chords) v.harmonySung = chordMetrics(truth.chords, w.sung)
      if (sylTruth) v.lyrics = lyricMetrics(sylTruth, w.melody)
      if (o.key && truth.key) v.key = keyScore(truth.key, { tonic: (((o.key.tonic - o.transpose) % 12) + 12) % 12, minor: o.key.minor })
    }
    if (voicing === voicings[0]) v.chordsWritten = written(score, o).chords.map((c) => `${c.start.toFixed(1)} ${label(c)}`).slice(0, 40).join(' | ')
    entry.voicings[voicing] = v
  }
  const first = entry.voicings[voicings[0]]
  console.log(
    `  ${(wallMs / 1000).toFixed(1)} s` +
      (first?.melody ? `  melody RPA ${first.melody.rawPitch} RCA ${first.melody.rawChroma} noteF1(150ms) ${first.melody.noteF1Loose}` : '') +
      (first?.chords ? `  chords root ${first.chords.root} majmin ${first.chords.majmin}` : '') +
      `  ‖ par/100 ${first?.score.parallelsPer100} short(lead) ${first?.score.shortNoteFracLead} rests/bar ${first?.score.restsPerBarLead}`,
  )
  results.push(entry)
}

// ── Aggregates ───────────────────────────────────────────────────────────

const ok = results.filter((r) => !r.error)
const avg = (rows, get) => round(mean(rows.map(get).filter((x) => typeof x === 'number')), 4)
const synth = ok.filter((r) => r.kind === 'synth') // means over these, so runs stay comparable
const truthRows = ok.filter((r) => r.kind === 'synth' || r.frontEnd || Object.values(r.voicings).some((v) => v.melody || v.chords)) // rows: annotated real songs too
const MELODY = ['rawPitch', 'rawChroma', 'overall', 'voicingRecall', 'voicingFalseAlarm', 'noteF1', 'noteF1Loose', 'noteF1Chroma', 'noteF1Offset']
const CHORDS = ['root', 'majmin', 'relativeConfusion', 'segmentation', 'changesPerMinute']
const LYRICS = ['syllable', 'word', 'syllableFirst', 'wordFirst']
const SCORE = ['validBars', 'rangeOutBacking', 'rangeOutLead', 'parallelsPer100', 'crossingFrac', 'spacingFrac', 'harshFrac', 'meanLeapBacking', 'bigLeapFracBacking', 'shortNoteFracLead', 'shortNoteFracBacking', 'restsPerBarLead', 'shortRestsPerBarLead', 'notesPerBarBacking', 'backingInChord']
const aggregate = {
  frontEnd: {
    melody: Object.fromEntries(MELODY.map((k) => [k, avg(synth, (r) => r.frontEnd?.melody?.[k])])),
    chords: Object.fromEntries(CHORDS.map((k) => [k, avg(synth, (r) => r.frontEnd?.chords?.[k])])),
    beats: { beatF: avg(synth, (r) => r.frontEnd?.beats?.beatF), beatFAnyLevel: avg(synth, (r) => r.frontEnd?.beats?.beatFAnyLevel) },
  },
  voicings: Object.fromEntries(
    voicings.map((v) => [
      v,
      {
        melody: Object.fromEntries(MELODY.map((k) => [k, avg(synth, (r) => r.voicings[v]?.melody?.[k])])),
        chords: Object.fromEntries(CHORDS.map((k) => [k, avg(synth, (r) => r.voicings[v]?.chords?.[k])])),
        harmonySung: Object.fromEntries(CHORDS.map((k) => [k, avg(synth, (r) => r.voicings[v]?.harmonySung?.[k])])),
        key: avg(synth, (r) => r.voicings[v]?.key),
        lyrics: Object.fromEntries(LYRICS.map((k) => [k, avg(synth, (r) => r.voicings[v]?.lyrics?.[k])])),
        score: Object.fromEntries(SCORE.map((k) => [k, k === 'validBars' ? avg(ok, (r) => (r.voicings[v] ? Number(r.voicings[v].score.validBars) : null)) : avg(ok, (r) => r.voicings[v]?.score?.[k])])),
      },
    ]),
  ),
  runtime: {
    meanRtf: avg(ok, (r) => r.rtf),
    totalWallS: round(ok.reduce((s, r) => s + r.wallMs, 0) / 1000, 1),
    setupS: round(setupMs / 1000, 1),
  },
}

let commit = null
try {
  commit = execSync('git rev-parse --short HEAD', { cwd: HERE }).toString().trim()
} catch {}
const report = {
  adapter: adapterName,
  commit,
  date: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model, cores: cpus().length, memGB: round(totalmem() / 2 ** 30, 1), node: process.version, platform: process.platform },
  voicings,
  reuseAnalysis: flag('reuse-analysis'),
  aggregate,
  songs: results,
}
writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 1))

// ── Summary ──────────────────────────────────────────────────────────────

const f = (x) => (x === null || x === undefined ? '–' : typeof x === 'number' ? String(round(x, 3)) : String(x))
const lines = []
lines.push(`# Arranger bench — ${adapterName} @ ${commit ?? '?'}`, '', `${report.date} · ${report.machine.cpu} (${report.machine.cores} threads) · ${ok.length}/${results.length} songs ok · voicings ${voicings.join(', ')}`, '')
if (adapter.notes) lines.push(`Analysis: ${opt('analysis-from') ?? 'computed'}${process.env.LOOKUP_BACKEND ? ` · back end: ${process.env.LOOKUP_BACKEND}` : ''}`, '', adapter.notes, '')
lines.push('## Front end (songs with truth; raw output before the arranger; means over synthetic songs)', '')
lines.push('| song | melody RPA | RCA | VR | VFA | noteF1 50ms | noteF1 150ms | chords root | majmin | rel. conf. | seg | beat F | beat F any |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for (const r of truthRows) {
  const m = r.frontEnd?.melody ?? {}
  const c = r.frontEnd?.chords ?? {}
  const b = r.frontEnd?.beats ?? {}
  lines.push(`| ${r.id} | ${f(m.rawPitch)} | ${f(m.rawChroma)} | ${f(m.voicingRecall)} | ${f(m.voicingFalseAlarm)} | ${f(m.noteF1)} | ${f(m.noteF1Loose)} | ${f(c.root)} | ${f(c.majmin)} | ${f(c.relativeConfusion)} | ${f(c.segmentation)} | ${f(b.beatF)} | ${f(b.beatFAnyLevel)} |`)
}
const fe = aggregate.frontEnd
lines.push(`| **mean** | ${f(fe.melody.rawPitch)} | ${f(fe.melody.rawChroma)} | ${f(fe.melody.voicingRecall)} | ${f(fe.melody.voicingFalseAlarm)} | ${f(fe.melody.noteF1)} | ${f(fe.melody.noteF1Loose)} | ${f(fe.chords.root)} | ${f(fe.chords.majmin)} | ${f(fe.chords.relativeConfusion)} | ${f(fe.chords.segmentation)} | ${f(fe.beats.beatF)} | ${f(fe.beats.beatFAnyLevel)} |`, '')
for (const v of voicings) {
  lines.push(`## Arrangement: ${v}`, '')
  lines.push('Written tune, chord symbols and sung harmony vs truth (means over synthetic songs):', '')
  lines.push('| song | RPA | RCA | noteF1 150ms | noteF1 chroma | symbols root | symbols majmin | sung root | sung majmin | key |', '|---|---|---|---|---|---|---|---|---|---|')
  for (const r of truthRows) {
    const x = r.voicings[v]
    if (!x) continue
    lines.push(`| ${r.id} | ${f(x.melody?.rawPitch)} | ${f(x.melody?.rawChroma)} | ${f(x.melody?.noteF1Loose)} | ${f(x.melody?.noteF1Chroma)} | ${f(x.chords?.root)} | ${f(x.chords?.majmin)} | ${f(x.harmonySung?.root)} | ${f(x.harmonySung?.majmin)} | ${f(x.key)} |`)
  }
  const a = aggregate.voicings[v]
  lines.push(`| **mean** | ${f(a.melody.rawPitch)} | ${f(a.melody.rawChroma)} | ${f(a.melody.noteF1Loose)} | ${f(a.melody.noteF1Chroma)} | ${f(a.chords.root)} | ${f(a.chords.majmin)} | ${f(a.harmonySung.root)} | ${f(a.harmonySung.majmin)} | ${f(a.key)} |`, '')
  const lyricRows = truthRows.filter((r) => r.voicings[v]?.lyrics)
  if (lyricRows.length) {
    lyricRows.length && lines.push('Lyric placement (synthetic songs whose source score has words: truth syllables written on a tune note within ±150 ms; "first pass" = the first time through the verse only):', '')
    lines.push('| song | syllables | words | syllables, first pass | words, first pass | truth syllables | written syllables |', '|---|---|---|---|---|---|---|')
    for (const r of lyricRows) {
      const l = r.voicings[v].lyrics
      lines.push(`| ${r.id} | ${f(l.syllable)} | ${f(l.word)} | ${f(l.syllableFirst)} | ${f(l.wordFirst)} | ${l.truthSyllables} | ${l.writtenSyllables} |`)
    }
    const l = a.lyrics
    lines.push(`| **mean** | ${f(l.syllable)} | ${f(l.word)} | ${f(l.syllableFirst)} | ${f(l.wordFirst)} | | |`, '')
  }
  lines.push('Score quality (all songs):', '')
  lines.push('| song | bars ok | range out (backing) | parallels /100 | crossing | spacing | harsh | mean leap | short notes (lead) | rests/bar (lead) | notes/bar (backing) | backing in chord |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const r of ok) {
    const s = r.voicings[v]?.score
    if (!s) continue
    lines.push(`| ${r.id} | ${s.validBars ? 'yes' : 'NO'} | ${f(s.rangeOutBacking)} | ${f(s.parallelsPer100)} | ${f(s.crossingFrac)} | ${f(s.spacingFrac)} | ${f(s.harshFrac)} | ${f(s.meanLeapBacking)} | ${f(s.shortNoteFracLead)} | ${f(s.restsPerBarLead)} | ${f(s.notesPerBarBacking)} | ${f(s.backingInChord)} |`)
  }
  const s = a.score
  lines.push(`| **mean** | ${f(s.validBars)} | ${f(s.rangeOutBacking)} | ${f(s.parallelsPer100)} | ${f(s.crossingFrac)} | ${f(s.spacingFrac)} | ${f(s.harshFrac)} | ${f(s.meanLeapBacking)} | ${f(s.shortNoteFracLead)} | ${f(s.restsPerBarLead)} | ${f(s.notesPerBarBacking)} | ${f(s.backingInChord)} |`, '')
}
const infoRows = ok.filter((r) => r.info)
if (infoRows.length) {
  lines.push('## Adapter notes (per song)', '', '| song | chords | words | shift | coverage | fit vs audio | lines sung | syllables placed | notes used | align ms | reasons |', '|---|---|---|---|---|---|---|---|---|---|---|')
  for (const r of infoRows) {
    const i = r.info
    lines.push(`| ${r.id} | ${i.chords ?? '–'} | ${i.words ?? '–'} | ${f(i.shift)} | ${f(i.coverage)} | ${f(i.fitRatio)} | ${f(i.lines)} | ${f(i.placed)} | ${f(i.noteUse)} | ${f(i.ms)} | ${(i.reasons ?? []).join('; ') || '–'} |`)
  }
  lines.push('')
}
lines.push('## Runtime', '', '| song | audio s | wall s | RTF | stages (s) |', '|---|---|---|---|---|')
for (const r of ok) lines.push(`| ${r.id} | ${r.seconds} | ${(r.wallMs / 1000).toFixed(1)} | ${r.rtf} | ${Object.entries(r.stages).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)}`).join(', ')} |`)
lines.push('', `Model setup ${aggregate.runtime.setupS} s; mean RTF ${aggregate.runtime.meanRtf}; total ${aggregate.runtime.totalWallS} s.`)
for (const r of results.filter((x) => x.error)) lines.push('', `**${r.id} failed:** ${r.error}`)
writeFileSync(join(out, 'summary.md'), `${lines.join('\n')}\n`)
console.log(`\nwrote ${join(out, 'results.json')} and summary.md`)
