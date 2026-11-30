import { BOUNDS, EDIT_OPS, OP_PHASES } from './schema.js'
import { position } from './draft.js'

/**
 * The melody agent's edits applied to the draft, deterministically:
 * always from the draft (never on a previous attempt's result), in a
 * fixed order (drop → merge → split → shift_octave → set_pitch → retime
 * → syllables; the model's order within each), each op checked against
 * its bounds (schema.js's BOUNDS). An op that breaks a bound, names a
 * note that no longer exists, or lacks a field is rejected with a code
 * and a reason, not skipped silently: rejections fail the gate
 * (verifyMelody's `ops`). There is no insert: the model can't add a note
 * nobody heard. `split` gives the new second half the id `<id>.1` (or
 * `.2`, … if taken).
 *
 * Returns { notes: [{ id, start, end, midi, syllable?, confidence }],
 * applied: [{ ...edit, bar, beat, from }], rejected: [{ index, op, code,
 * message }] }. Pure; see agent-design.md §2.
 */
export function applyMelodyEdits(draft, edits = []) {
  const { beatsPerBar } = draft.grid
  const notes = draft.notes.map((n) => ({ id: n.id, start: n.start, end: n.end, midi: n.midi, ...(n.syllable ? { syllable: { ...n.syllable } } : {}), confidence: 1 }))
  const used = new Set(notes.map((n) => n.id))
  const applied = []
  const rejected = []
  const reject = (index, edit, code, message) => rejected.push({ index, op: edit?.op ?? null, id: edit?.id ?? edit?.ids?.[0] ?? null, code, message })

  edits.forEach((edit, index) => {
    if (!EDIT_OPS.includes(edit?.op)) reject(index, edit, 'unknown_op', `"${edit?.op}" is not an edit this arranger knows`)
  })
  for (const phase of OP_PHASES) {
    edits.forEach((edit, index) => {
      if (!phase.includes(edit?.op)) return
      const confidence = edit.confidence
      if (typeof confidence !== 'number' || confidence < 0 || confidence > 1) return reject(index, edit, 'fields', 'confidence must be a number from 0 to 1')
      const target = edit.op === 'merge' ? edit.ids?.[0] : edit.id
      const found = notes.find((n) => n.id === target)
      const before = found ? { start: found.start, end: found.end, midi: found.midi } : null // as it was: the ops change notes in place
      const problem = OPS[edit.op](notes, edit, { draft, used })
      if (problem) return reject(index, edit, ...problem)
      applied.push({ ...edit, ...(before ? position(before.start, beatsPerBar) : {}), from: before })
    })
  }
  return { notes, applied, rejected }
}

const isInt = Number.isInteger
const find = (notes, id) => notes.findIndex((n) => n.id === id)
const touch = (note, confidence) => {
  note.confidence = Math.min(note.confidence, confidence)
}

/** Each op on the working `notes` (changed in place): undefined when applied, or [code, message]. */
const OPS = {
  drop(notes, { id }) {
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id} (dropped or merged by an earlier edit?)`]
    notes.splice(i, 1)
  },

  merge(notes, { ids, confidence }) {
    if (!Array.isArray(ids) || ids.length < 2) return ['fields', 'merge needs two or more ids']
    const at = ids.map((id) => find(notes, id))
    const missing = ids.filter((_, k) => at[k] < 0)
    if (missing.length) return ['unknown_id', `no note ${missing.join(', ')}`]
    if (at.some((i, k) => i !== at[0] + k)) return ['not_consecutive', `${ids.join(', ')} are not consecutive notes`]
    const group = at.map((i) => notes[i])
    const longest = group.reduce((best, n) => (n.end - n.start > best.end - best.start ? n : best))
    let syllable
    for (const n of group) {
      if (!n.syllable) continue
      if (!syllable) syllable = { ...n.syllable }
      else if (n.syllable.word === syllable.word && n.syllable.from === syllable.to + 1) syllable.to = n.syllable.to
    }
    const merged = { id: ids[0], start: group[0].start, end: group.at(-1).end, midi: longest.midi, ...(syllable ? { syllable } : {}), confidence: Math.min(confidence, ...group.map((n) => n.confidence)) }
    notes.splice(at[0], group.length, merged)
  },

  split(notes, { id, at, midi_after: after, confidence }, { used }) {
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    const note = notes[i]
    if (!isInt(at) || at <= note.start || at >= note.end) return ['bounds', `split point ${at} is not strictly inside ${id} (${note.start}–${note.end})`]
    if (after !== undefined && (!isInt(after) || Math.abs(after - note.midi) > BOUNDS.pitchSteps)) return ['bounds', `midi_after ${after} is more than ${BOUNDS.pitchSteps} semitones from ${id}'s ${note.midi}`]
    let k = 1
    while (used.has(`${id}.${k}`)) k += 1
    const newId = `${id}.${k}`
    used.add(newId)
    touch(note, confidence)
    notes.splice(i + 1, 0, { id: newId, start: at, end: note.end, midi: after ?? note.midi, confidence: note.confidence })
    note.end = at
  },

  shift_octave(notes, { id, octaves, confidence }) {
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    if (!BOUNDS.octaves.includes(octaves)) return ['bounds', `octaves must be one of ${BOUNDS.octaves.join(', ')}, not ${octaves}`]
    notes[i].midi += 12 * octaves
    touch(notes[i], confidence)
  },

  set_pitch(notes, { id, midi, confidence }) {
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    if (!isInt(midi)) return ['fields', 'set_pitch needs an integer midi']
    if (Math.abs(midi - notes[i].midi) > BOUNDS.pitchSteps) return ['bounds', `set_pitch moves ${id} by ${midi - notes[i].midi} semitones; at most ${BOUNDS.pitchSteps} (use shift_octave for octaves)`]
    notes[i].midi = midi
    touch(notes[i], confidence)
  },

  retime(notes, { id, start, end, confidence }) {
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    if (start === undefined && end === undefined) return ['fields', 'retime needs a start or an end']
    if ((start !== undefined && !isInt(start)) || (end !== undefined && !isInt(end))) return ['fields', 'retime start/end must be integer slots']
    const note = notes[i]
    const s = start ?? note.start
    const e = end ?? note.end
    if (Math.abs(s - note.start) > BOUNDS.retimeSlots || Math.abs(e - note.end) > BOUNDS.retimeSlots) return ['bounds', `retime moves an edge of ${id} more than ${BOUNDS.retimeSlots} slots`]
    if (s < (notes[i - 1]?.end ?? 0) || e > (notes[i + 1]?.start ?? Infinity)) return ['bounds', `retime moves ${id} past a neighbouring note`]
    if (e - s < 1) return ['bounds', `retime leaves ${id} shorter than a sixteenth`]
    note.start = s
    note.end = e
    touch(note, confidence)
  },

  assign_syllable(notes, { id, word, index, through, confidence }, { draft }) {
    if (!draft.words) return ['words_off', 'the words were not sent; syllable edits are off']
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    const w = draft.words[word]
    if (!isInt(word) || !w) return ['fields', `no word ${word}`]
    const last = through ?? index
    if (!isInt(index) || !isInt(last) || index < 0 || last < index || last >= w.syllables.length) return ['bounds', `word ${word} ("${w.text}") has syllables 0–${w.syllables.length - 1}; ${index}…${last} is not a range of them`]
    notes[i].syllable = { word, from: index, to: last }
    touch(notes[i], confidence)
  },

  clear_syllable(notes, { id, confidence }, { draft }) {
    if (!draft.words) return ['words_off', 'the words were not sent; syllable edits are off']
    const i = find(notes, id)
    if (i < 0) return ['unknown_id', `no note ${id}`]
    delete notes[i].syllable
    touch(notes[i], confidence)
  },
}
