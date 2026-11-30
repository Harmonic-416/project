import { TEMPLATES } from '../../../guitar/song/transcribe/chords.js'

/**
 * The arranger agent's closed vocabularies: the JSON schemas the models
 * answer in (sent as structured outputs by the worker's client, and
 * checked again here by `validate` before anything is applied), the edit
 * ops, and the bounds the applier and the gates enforce. Models never
 * author a pitch or a time outside these fields.
 *
 * Only the JSON Schema subset structured outputs accept is used: type,
 * enum, anyOf, properties, required, items, additionalProperties: false
 * (no numeric or string constraints: the bounds below are enforced in code).
 *
 * Pure; see agent-design.md (openspec/changes/add-vocal-arranger/).
 */

export const EDIT_OPS = ['shift_octave', 'set_pitch', 'retime', 'split', 'merge', 'drop', 'assign_syllable', 'clear_syllable']

/** The fixed order edits are applied in, whatever order the model lists them (syllable ops together, last). */
export const OP_PHASES = [['drop'], ['merge'], ['split'], ['shift_octave'], ['set_pitch'], ['retime'], ['assign_syllable', 'clear_syllable']]

export const BOUNDS = {
  octaves: [-2, -1, 1, 2],
  pitchSteps: 2, // set_pitch, and split's midi_after: semitones from the note's pitch
  retimeSlots: 2, // how far retime moves an edge
  attempts: 3, // model calls per stage
  budget: { drops: 0.15, pitches: 0.1, ops: 0.4 }, // of the draft's notes
  range: { span: 22, window: 19, share: 0.95 },
  leap: 12, // semitones: a larger leap between notes the edits made neighbours, or re-pitched, is a new octave error
  evidenceLeap: 9, // leaps the draft shows the model as suspects
  coverage: { lost: 2, share: 0.85 },
  textCap: 160, // characters of model text kept per note
  listCap: 30, // changes / unsure entries kept
}

const string = { type: 'string' }
const integer = { type: 'integer' }
const strictObject = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required })

export const EDIT_SCHEMA = strictObject(
  {
    op: { type: 'string', enum: EDIT_OPS },
    id: string,
    ids: { type: 'array', items: string },
    octaves: { type: 'integer', enum: BOUNDS.octaves },
    midi: integer,
    start: integer,
    end: integer,
    at: integer,
    midi_after: integer,
    word: integer,
    index: integer,
    through: integer,
    reason: string,
    confidence: { type: 'number' },
  },
  ['op', 'reason', 'confidence'],
)

export const MELODY_EDITS_SCHEMA = strictObject(
  {
    edits: { type: 'array', items: EDIT_SCHEMA },
    unsure: { type: 'array', items: strictObject({ ids: { type: 'array', items: string }, note: string }, ['ids', 'note']) },
    summary: string,
  },
  ['edits', 'unsure', 'summary'],
)

/** Every chord name the harmony agent may pick (chords.js's templates), and null for no chord. */
export const CHORD_IDS = TEMPLATES.map((t) => t.id)
export const EVIDENCE = ['band', 'melody', 'progression']
export const MELODY_TONES = ['passing', 'suspension', 'anticipation', 'pedal']

export const HARMONY_PROPOSAL_SCHEMA = strictObject(
  {
    key: strictObject({ name: string, tonic: integer, minor: { type: 'boolean' }, reason: string }, ['name', 'tonic', 'minor', 'reason']),
    halfBars: {
      type: 'array',
      items: strictObject(
        {
          bar: integer,
          half: integer,
          chord: { anyOf: [{ type: 'string', enum: CHORD_IDS }, { type: 'null' }] },
          evidence: { type: 'string', enum: EVIDENCE },
          reason: string,
          confidence: { type: 'number' },
          melodyTone: { anyOf: [{ type: 'string', enum: MELODY_TONES }, { type: 'null' }] },
        },
        ['bar', 'half', 'chord', 'evidence', 'reason', 'confidence', 'melodyTone'],
      ),
    },
    unsure: { type: 'array', items: strictObject({ bar: integer, half: integer, note: string }, ['bar', 'half', 'note']) },
    summary: string,
  },
  ['key', 'halfBars', 'unsure', 'summary'],
)

const typeOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value)
const fits = (type, value) => {
  const actual = typeOf(value)
  return type === actual || (type === 'number' && actual === 'integer')
}

/** `value` checked against `schema` (the subset above): a list of problems, empty when it fits. */
export function validate(schema, value, path = '$') {
  if (schema.anyOf) return schema.anyOf.some((s) => validate(s, value, path).length === 0) ? [] : [`${path}: not any of the allowed forms`]
  if (schema.type && !fits(schema.type, value)) return [`${path}: expected ${schema.type}, got ${typeOf(value)}`]
  if (schema.enum && !schema.enum.includes(value)) return [`${path}: ${JSON.stringify(value)} is not one of the allowed values`]
  const problems = []
  if (schema.type === 'object') {
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(`${path}.${key}: missing`)
    for (const [key, v] of Object.entries(value)) {
      if (schema.properties?.[key]) problems.push(...validate(schema.properties[key], v, `${path}.${key}`))
      else if (schema.additionalProperties === false) problems.push(`${path}.${key}: not allowed`)
    }
  }
  if (schema.type === 'array' && schema.items) value.forEach((v, i) => problems.push(...validate(schema.items, v, `${path}[${i}]`)))
  return problems
}

/** Model text, trimmed to BOUNDS.textCap characters for storage. */
export const capText = (text) => {
  const s = String(text ?? '').trim()
  return s.length > BOUNDS.textCap ? `${s.slice(0, BOUNDS.textCap - 1)}…` : s
}
