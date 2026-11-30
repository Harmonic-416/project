import { BOUNDS, capText } from './schema.js'
import { position } from './draft.js'

/**
 * The arranger agent's report (the result's `agent`, and the worker job's
 * `summary.agent`): what each stage changed and why, the spots it wasn't
 * sure of, capped for storage; and agentSummary, the sentence and the
 * "spots to listen to" the Vocal tab shows for it. Pure.
 */

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
export const noteName = (midi) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`

const cap = (list) => list.slice(0, BOUNDS.listCap)

/** An applied edit in words: what happened to the note. */
export function describeEdit(edit, words) {
  switch (edit.op) {
    case 'shift_octave':
      return `moved ${edit.octaves < 0 ? 'down' : 'up'} ${Math.abs(edit.octaves) === 1 ? 'an octave' : 'two octaves'}`
    case 'set_pitch':
      return edit.from ? `changed from ${noteName(edit.from.midi)} to ${noteName(edit.midi)}` : `changed to ${noteName(edit.midi)}`
    case 'retime':
      return 'moved in time'
    case 'split':
      return 'split in two'
    case 'merge':
      return `${edit.ids.length} notes joined into one`
    case 'drop':
      return 'removed (not the singer)'
    case 'assign_syllable': {
      const w = words?.[edit.word]
      return w ? `sung on "${w.syllables.slice(edit.index, (edit.through ?? edit.index) + 1).join('')}"` : 'given a syllable'
    }
    case 'clear_syllable':
      return 'syllable removed'
    default:
      return edit.op
  }
}

const failureList = (failures) => cap(failures.map((f) => ({ code: f.code, message: capText(f.message) })))

/** The melody stage's report from the VerifiedMelody. */
export function melodyReport(melody, draft) {
  const where = (id) => {
    const note = draft.notes.find((n) => n.id === id) ?? melody.notes.find((n) => n.id === id)
    return note ? position(note.start, draft.grid.beatsPerBar) : { bar: null, beat: null }
  }
  return {
    status: melody.status,
    attempts: melody.attempts,
    edits: melody.applied.length,
    changes: cap(melody.applied.map((e) => ({ bar: e.bar ?? null, beat: e.beat ?? null, what: describeEdit(e, draft.words), why: capText(e.reason) }))),
    unsure: cap(melody.unsure.map((u) => ({ ...where(u.ids?.[0]), note: capText(u.note) }))),
    ...(melody.reason ? { reason: melody.reason } : {}),
    ...(melody.error ? { error: capText(melody.error) } : {}),
    ...(melody.failures.length ? { failures: failureList(melody.failures) } : {}),
    ...(melody.summary ? { summary: capText(melody.summary) } : {}),
  }
}

/** The harmony stage's report from the VerifiedHarmony. */
export function harmonyReport(harmony) {
  return {
    status: harmony.status,
    attempts: harmony.attempts ?? 0,
    key: harmony.keyName ?? null,
    changes: cap((harmony.changes ?? []).map((c) => ({ ...c, why: capText(c.why) }))),
    unsure: cap((harmony.unsure ?? []).map((u) => ({ bar: u.bar, half: u.half, note: capText(u.note) }))),
    ...(harmony.reason ? { reason: harmony.reason } : {}),
    ...(harmony.error ? { error: capText(harmony.error) } : {}),
    ...(harmony.failures?.length ? { failures: failureList(harmony.failures) } : {}),
    ...(harmony.summary ? { summary: capText(harmony.summary) } : {}),
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 'es'.slice(word.endsWith('x') ? 0 : 1)}`

/**
 * What the Vocal tab says about an arrangement's `agent` report: {
 * sentence, spots: ['Bar 20, beat 1: could be the backing singer', …] },
 * or null when the agent didn't run.
 */
export function agentSummary(agent) {
  if (!agent?.enabled) return null
  const { melody, harmony } = agent
  const verified = [melody, harmony].filter((s) => s?.status === 'verified')
  const fellBack = [melody, harmony].some((s) => s?.status === 'fallback')
  let sentence
  if (verified.length && !fellBack) {
    const fixes = [melody?.status === 'verified' ? `${plural(melody.edits ?? 0, 'fix')} to the tune` : null, harmony?.status === 'verified' ? `${plural(harmony.changes?.length ?? 0, 'fix')} to the chords` : null].filter(Boolean)
    sentence = `The melody and chords were checked by Harmonic’s arranger agent (${fixes.join(', ')}).`
  } else if (verified.length) {
    sentence = `Harmonic’s arranger agent checked the ${melody?.status === 'verified' ? 'melody' : 'chords'}; its fixes to the ${melody?.status === 'verified' ? 'chords' : 'melody'} couldn’t be confirmed, so those are as first heard.`
  } else {
    sentence = 'Harmonic’s arranger agent checked the melody and chords, but its fixes couldn’t be confirmed, so the plain arrangement is shown.'
  }
  const spots = [
    ...(melody?.unsure ?? []).map((u) => ({ bar: u.bar, at: u.beat != null ? `beat ${Math.round(u.beat * 100) / 100}` : null, note: u.note })),
    ...(harmony?.unsure ?? []).map((u) => ({ bar: u.bar, at: u.half ? 'second half' : 'first half', note: u.note })),
  ]
    .filter((s) => s.bar != null)
    .sort((a, b) => a.bar - b.bar)
    .map((s) => `Bar ${s.bar}${s.at ? `, ${s.at}` : ''}: ${s.note}`)
  return { sentence, spots }
}
