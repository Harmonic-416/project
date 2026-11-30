import { SLOTS_PER_BEAT } from '../../../guitar/song/transcribe/scoreXml.js'
import { syllabic } from '../lyrics.js'
import { sha256 } from './hash.js'
import { BOUNDS } from './schema.js'

/**
 * The melody gate (agent-design.md §3): what "verified" means for the
 * tune and its words after the agent's edits (applyEdits.js's result).
 * Every check must pass; a failure is { code, ids?, words?, message },
 * fed back to the model as is. Checks that compare with the draft
 * (range where the draft is already too wide, leaps, scale, words) only
 * fail on what the edits made worse: the edits may fix the draft's
 * faults, never add new ones, and fixing some but not all of them is
 * still better than the draft the fallback would keep.
 *
 * Pure.
 */
export function verifyMelody(draft, { notes, applied = [], rejected = [] }) {
  const failures = []
  const fail = (code, message, extra = {}) => failures.push({ code, message, ...extra })
  const { beatsPerBar, measures } = draft.grid
  const total = measures * beatsPerBar * SLOTS_PER_BEAT
  const n = draft.notes.length

  // structure
  const ids = new Set()
  notes.forEach((note, i) => {
    const next = notes[i + 1]
    if (ids.has(note.id)) fail('structure', `id ${note.id} appears twice`, { ids: [note.id] })
    ids.add(note.id)
    if (note.end - note.start < 1) fail('structure', `${note.id} is shorter than a sixteenth`, { ids: [note.id] })
    if (note.start < 0 || note.end > total) fail('structure', `${note.id} lies outside the song's ${measures} bars`, { ids: [note.id] })
    if (next && next.start < note.end) fail('structure', `${note.id} overlaps or comes after ${next.id}`, { ids: [note.id, next.id] })
  })
  if (!notes.length) fail('structure', 'no notes are left')

  // ops
  for (const r of rejected) fail('ops', `edit ${r.index} (${r.op ?? '?'}${r.id ? ` ${r.id}` : ''}) was rejected: ${r.code}: ${r.message}`, { ids: r.id ? [r.id] : [] })

  if (notes.length) {
    // range: a lead vocal's; where the draft itself is wider (octave errors or bleed left in it), the edits may not make it wider still
    const now = rangeOf(notes)
    const was = rangeOf(draft.notes)
    if (now.span > BOUNDS.range.span && now.span > was.span) fail('range', `the tune spans ${now.span} semitones (at most ${BOUNDS.range.span} for a lead vocal, or the draft's ${was.span}): an octave error is left or made`, { ids: now.ids })
    if (now.share < BOUNDS.range.share && now.share < was.share) fail('range', `only ${Math.round(100 * now.share)}% of the singing lies within ${BOUNDS.range.window} semitones (needs ${BOUNDS.range.share * 100}%, or the draft's ${Math.round(100 * was.share)}%)`)

    // leaps
    const base = (id) => id.split('.')[0]
    const draftLeaps = new Map()
    for (let i = 1; i < n; i += 1) {
      const size = Math.abs(draft.notes[i].midi - draft.notes[i - 1].midi)
      if (size > BOUNDS.leap) draftLeaps.set(`${draft.notes[i - 1].id}>${draft.notes[i].id}`, size)
    }
    for (let i = 1; i < notes.length; i += 1) {
      const size = Math.abs(notes[i].midi - notes[i - 1].midi)
      const was = draftLeaps.get(`${base(notes[i - 1].id)}>${base(notes[i].id)}`)
      if (size > BOUNDS.leap && (was === undefined || size > was)) fail('leaps', `${notes[i - 1].id}→${notes[i].id} leaps ${size} semitones, which the draft did not`, { ids: [notes[i - 1].id, notes[i].id] })
    }

    // scale
    if (draft.scale) {
      const scale = new Set(draft.scale)
      const outside = (list) => list.reduce((s, e) => s + (scale.has(((e.midi % 12) + 12) % 12) ? 0 : e.end - e.start), 0)
      if (outside(notes) > outside(draft.notes)) fail('scale', `more of the tune is outside the song's scale than in the draft (${outside(notes)} vs ${outside(draft.notes)} sixteenths): set_pitch must move toward the scale`)
    }
  }

  // budget
  const count = (op) => applied.filter((e) => e.op === op).length
  const ops = applied.length + rejected.length
  if (count('drop') > BOUNDS.budget.drops * n) fail('budget', `${count('drop')} notes dropped; at most ${Math.floor(BOUNDS.budget.drops * n)} (15%)`)
  if (count('set_pitch') > BOUNDS.budget.pitches * n) fail('budget', `${count('set_pitch')} pitches set; at most ${Math.floor(BOUNDS.budget.pitches * n)} (10%)`)
  if (ops > BOUNDS.budget.ops * n) fail('budget', `${ops} edits; at most ${Math.floor(BOUNDS.budget.ops * n)} (40% of the notes): a rewritten melody is a guessed one`)

  // words
  const words = draft.words
  if (words?.length) {
    const before = wordProblems(draft.notes, words)
    for (const [word, message] of wordProblems(notes, words)) if (!before.has(word)) fail('lyricsRoundTrip', message, { words: [word] })

    const placedIn = (list) => new Set(list.filter((e) => e.syllable).map((e) => e.syllable.word)).size
    const drafted = placedIn(draft.notes)
    const placed = placedIn(notes)
    const overlapping = words.filter((w) => notes.some((e) => e.start < Math.max(w.end, w.start + 1) && e.end > w.start)).length
    // At least 85% of the words sung over notes, less two; but a share the draft itself misses (162 of 205 on a real song) can't be asked of the edits: then the draft's count, less two.
    const floor = Math.min(drafted, Math.ceil(BOUNDS.coverage.share * overlapping)) - BOUNDS.coverage.lost
    if (placed < floor) fail('lyricsCoverage', `${placed} words are on notes; at least ${floor} must be (the draft had ${drafted}, of ${overlapping} sung over notes)`)

    const syllables = notes.reduce((s, e) => s + (e.syllable ? e.syllable.to - e.syllable.from + 1 : 0), 0)
    const available = words.reduce((s, w) => s + w.syllables.length, 0)
    if (syllables > available) fail('countSanity', `${syllables} syllables placed, but the words have ${available}`)
  }

  return { ok: failures.length === 0, failures }
}

/** A tune's range: { span (semitones), share (of the sung time within BOUNDS.range.window semitones), ids (the lowest and highest notes) }. */
function rangeOf(notes) {
  if (!notes.length) return { span: 0, share: 1, ids: [] }
  const sung = notes.reduce((s, e) => s + (e.end - e.start), 0) || 1
  const pitches = notes.map((e) => e.midi)
  const low = Math.min(...pitches)
  const high = Math.max(...pitches)
  let best = 0
  for (let lo = low; lo <= high; lo += 1) best = Math.max(best, notes.filter((e) => e.midi >= lo && e.midi <= lo + BOUNDS.range.window).reduce((s, e) => s + (e.end - e.start), 0))
  return { span: high - low, share: best / sung, ids: [notes[pitches.indexOf(low)].id, notes[pitches.indexOf(high)].id] }
}

/**
 * The words whose syllables don't read back: Map(word id → why). A word on
 * notes must have its syllables in order on consecutive notes, from the
 * first to the last, each note one syllable (or the rest of the word on
 * its last note), the notes starting within [word.start − 1, the next
 * word's start).
 */
export function wordProblems(notes, words) {
  const byWord = new Map()
  notes.forEach((e, i) => {
    if (!e.syllable) return
    if (!byWord.has(e.syllable.word)) byWord.set(e.syllable.word, [])
    byWord.get(e.syllable.word).push(i)
  })
  const problems = new Map()
  for (const [word, at] of byWord) {
    const w = words[word]
    if (!w) {
      problems.set(word, `notes carry a word ${word} that doesn't exist`)
      continue
    }
    const sung = at.map((i) => notes[i])
    const quote = `"${w.text}" (word ${word})`
    if (at.some((i, k) => i !== at[0] + k)) problems.set(word, `${quote}: its syllables are not on consecutive notes (${sung.map((e) => e.id).join(', ')})`)
    else if (sung[0].syllable.from !== 0 || sung.at(-1).syllable.to !== w.syllables.length - 1 || sung.some((e, k) => k > 0 && e.syllable.from !== sung[k - 1].syllable.to + 1)) {
      problems.set(word, `${quote}: the syllables on ${sung.map((e) => e.id).join(', ')} don't read back as ${w.syllables.join('-')} in order`)
    } else {
      const next = words[word + 1]?.start ?? Infinity
      const outside = sung.filter((e) => e.start < w.start - 1 || e.start >= next)
      if (outside.length) problems.set(word, `${quote}: ${outside.map((e) => e.id).join(', ')} start outside the word's time (slots ${w.start - 1}–${next - 1})`)
    }
  }
  return problems
}

/** `notes` with each syllable written out as a MusicXML lyric ({ text, syllabic }), as placeLyrics writes them. */
export function lyricsOf(notes, words) {
  const counts = new Map()
  const seen = new Map()
  for (const e of notes) if (e.syllable) counts.set(e.syllable.word, (counts.get(e.syllable.word) ?? 0) + 1)
  return notes.map((e) => {
    const { syllable, ...rest } = e
    const w = syllable && words?.[syllable.word]
    if (!w) return rest
    const i = seen.get(syllable.word) ?? 0
    seen.set(syllable.word, i + 1)
    return { ...rest, lyric: { text: w.syllables.slice(syllable.from, syllable.to + 1).join(''), syllabic: syllabic(i, counts.get(syllable.word)) } }
  })
}

/** The fingerprint of a verified melody's notes (id, time, pitch, lyric): every later stage checks it. */
export function melodyHash(notes) {
  return sha256(JSON.stringify(notes.map((e) => [e.id, e.start, e.end, e.midi, e.lyric?.text ?? null, e.lyric?.syllabic ?? null])))
}

/** Throws when `melody` (a VerifiedMelody) changed after the gate: a programming error, not a fallback. */
export function assertMelody(melody) {
  if (melodyHash(melody.notes) !== melody.hash) throw new Error('The verified melody changed after the gate.')
}
