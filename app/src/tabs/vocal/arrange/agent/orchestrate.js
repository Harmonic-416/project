import { arrangeSong, composeParts, ensembleOf, keyOf } from '../arrange.js'
import { planLyrics } from '../lyrics.js'
import { applyMelodyEdits } from './applyEdits.js'
import { draftMelody } from './draft.js'
import { AgentUnavailable } from './errors.js'
import { harmonyCandidates } from './harmonyInput.js'
import { checkParts } from './partsCheck.js'
import { HARMONY_SYSTEM, MELODY_SYSTEM, renderFeedback, renderHarmonyPrompt, renderMelodyPrompt } from './prompts.js'
import { harmonyReport, melodyReport } from './report.js'
import { BOUNDS, HARMONY_PROPOSAL_SCHEMA, MELODY_EDITS_SCHEMA, capText, validate } from './schema.js'
import { toBeatTrack, verifyHarmony } from './verifyHarmony.js'
import { assertMelody, lyricsOf, melodyHash, verifyMelody } from './verifyMelody.js'

/**
 * The arranger with its agent (agent-design.md §1): the melody first,
 * checked and fixed by a model's bounded edits and fixed as ground truth
 * by the gate; then the chords, re-ranked by a second model against that
 * fixed melody and checked by the harmony gate; then the parts,
 * deterministic as ever (arrange.js's writeParts), with a report on them
 * (partsCheck.js). Every stage falls back to today's output on a gate it
 * can't pass in three attempts, an API error or a timeout, so this always
 * returns an arrangement (or null with no singing, like arrangeSong).
 *
 * `options.agent`: { melody, harmony: async ({ system, user }, schema,
 * { signal }) → JSON (the signal aborts when the stage gives up waiting),
 * models?: { melody, harmony } (names for the report), usage?: () → running
 * totals { inputTokens, outputTokens, calls? } (the report counts this
 * job's), limits?: as `options.limits` }. `options.onStage(id)` is told when each
 * check starts ('melody_check', 'harmony_check'). `options.sendWords:
 * false` keeps the words from the model (syllables re-placed by
 * lyrics.js). `options.limits`: { callMs, melodyMs, harmonyMs }.
 * `options.onDetail({ draft, melody, harmony })`, for replay.js: each
 * stage's whole outcome (every edit and chord change, uncapped), which the
 * stored report only summarises. Other
 * options are arrangeSong's. Returns arrangeSong's result plus `agent`.
 *
 * Pure apart from the hooks and the clock; no SDK here (the worker's
 * client is worker/arranger/agent/client.js).
 */

// callMs: one hook call, which may be two API requests (the client asks once more, for a shorter answer, when one is cut off;
// each request has its own 90 s timeout there); melodyMs / harmonyMs: a stage's three attempts together.
export const LIMITS = { callMs: 190_000, melodyMs: 240_000, harmonyMs: 240_000 }

/** `work(signal)` raced against `ms`; on time running out the signal is aborted (so the worker's client drops the request) and AgentUnavailable 'timeout' thrown. */
function withTimeout(work, ms) {
  const controller = new AbortController()
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new AgentUnavailable(`No answer in ${Math.round(ms / 1000)} s`, 'timeout'))
    }, ms)
  })
  return Promise.race([Promise.resolve().then(() => work(controller.signal)), late]).finally(() => clearTimeout(timer))
}

/**
 * Ask, check, and ask again with the failures as feedback, up to
 * BOUNDS.attempts times within `stageMs`. `check(answer)` → { ok,
 * failures, ...outcome }. Returns { status: 'verified' | 'fallback',
 * attempts, answer, outcome, failures, reason? }.
 */
export async function gated({ hook, system, schema, render, check, kind, callMs, stageMs }) {
  const deadline = Date.now() + stageMs
  let feedback = null
  let failures = []
  let answer = null
  let attempts = 0
  for (let attempt = 1; attempt <= BOUNDS.attempts; attempt += 1) {
    const left = deadline - Date.now()
    if (left <= 0) return { status: 'fallback', attempts, answer, failures, reason: 'timeout' }
    attempts = attempt
    try {
      answer = await withTimeout((signal) => hook({ system, user: render(feedback) }, schema, { signal }), Math.min(callMs, left))
    } catch (err) {
      return { status: 'fallback', attempts, answer: null, failures, reason: err instanceof AgentUnavailable ? err.reason : 'api', error: capText(err?.message ?? err) }
    }
    const shape = answer && typeof answer === 'object' ? validate(schema, answer) : ['$: the answer is not a JSON object']
    if (shape.length) failures = [{ code: 'schema', message: shape.slice(0, 8).join('; ') }]
    else {
      const outcome = check(answer)
      if (outcome.ok) return { status: 'verified', attempts, answer, outcome, failures: [] }
      failures = outcome.failures
    }
    feedback = renderFeedback(failures, kind)
  }
  return { status: 'fallback', attempts, answer, failures, reason: 'gate' }
}

/** The melody stage: the draft, the model's edits through the gate, and the VerifiedMelody (or the draft, as fallback). */
export async function checkMelody(draft, context, hook, { callMs, stageMs }) {
  const { sendWords, words, wordsOnGrid, grid } = context
  // Without the words sent, the syllables go back on by lyrics.js's own rule after the edits.
  const withWords = (notes) => {
    if (sendWords || !words) return notes
    const out = notes.map(({ syllable: _syllable, ...n }) => n)
    for (const { word, notes: at, ranges } of planLyrics(out, words, grid.toSlot)) at.forEach((i, k) => (out[i].syllable = { word, from: ranges[k][0], to: ranges[k][1] }))
    return out
  }
  const run = await gated({
    hook,
    system: MELODY_SYSTEM,
    schema: MELODY_EDITS_SCHEMA,
    kind: 'edits',
    render: (feedback) => renderMelodyPrompt(draft, feedback),
    check: (answer) => {
      const result = applyMelodyEdits(draft, answer.edits)
      result.notes = withWords(result.notes)
      return { ...verifyMelody(draft, result), result }
    },
    callMs,
    stageMs,
  })
  const verified = run.status === 'verified'
  const source = verified ? run.outcome.result.notes : withWords(draft.notes.map((n) => ({ id: n.id, start: n.start, end: n.end, midi: n.midi, ...(n.syllable ? { syllable: n.syllable } : {}), confidence: 1 })))
  const notes = lyricsOf(source, wordsOnGrid).map((n) => ({ id: n.id, start: n.start, end: n.end, midi: n.midi, ...(n.lyric ? { lyric: n.lyric } : {}), confidence: n.confidence }))
  return {
    status: run.status,
    attempts: run.attempts,
    notes,
    applied: verified ? run.outcome.result.applied : [],
    rejected: verified ? [] : (run.outcome?.result.rejected ?? []),
    unsure: Array.isArray(run.answer?.unsure) ? run.answer.unsure : [],
    summary: typeof run.answer?.summary === 'string' ? run.answer.summary : '',
    failures: run.failures,
    ...(run.reason ? { reason: run.reason } : {}),
    ...(run.error ? { error: run.error } : {}),
    hash: melodyHash(notes),
  }
}

/**
 * The harmony stage: the candidates for the fixed melody, the model's pick
 * through the gate, and the chord track and key for writeParts (or today's
 * track and an estimated key, as fallback). Skipped without the beats'
 * pitch profiles.
 */
export async function checkHarmony(context, melody, hook, { callMs, stageMs }) {
  const input = harmonyCandidates(context, melody)
  if (!input) return { status: 'skipped', reason: 'no beat profiles', attempts: 0, track: context.track, key: null }
  const run = await gated({
    hook,
    system: HARMONY_SYSTEM,
    schema: HARMONY_PROPOSAL_SCHEMA,
    kind: 'chords',
    render: (feedback) => renderHarmonyPrompt(input, feedback),
    check: (answer) => verifyHarmony(input, answer, melody),
    callMs,
    stageMs,
  })
  const unsure = Array.isArray(run.answer?.unsure) ? run.answer.unsure : []
  const summary = typeof run.answer?.summary === 'string' ? run.answer.summary : ''
  const common = { attempts: run.attempts, unsure, summary, failures: run.failures, ...(run.reason ? { reason: run.reason } : {}), ...(run.error ? { error: run.error } : {}) }
  // Every half-bar, today's chord and the one written (for replay.js's comparison; the report keeps only the changes).
  const table = (proposal) => input.halfBars.map((h, i) => ({ bar: h.bar, half: h.half, baseline: h.baseline, chord: proposal ? proposal.halfBars[i].chord : h.baseline, ...(proposal ? { evidence: proposal.halfBars[i].evidence } : {}) }))
  if (run.status !== 'verified') return { status: 'fallback', track: context.track, key: null, halfBars: table(null), ...common }
  const proposal = run.answer
  const changes = input.halfBars
    .map((h, i) => ({ bar: h.bar, half: h.half, from: h.baseline, to: proposal.halfBars[i].chord, why: proposal.halfBars[i].reason }))
    .filter((c) => c.from !== c.to)
  const key = { tonic: proposal.key.tonic, minor: proposal.key.minor }
  return { status: 'verified', track: toBeatTrack(input, proposal, context.track), key, keyName: keyOf(key.tonic, key.minor).name, changes, halfBars: table(proposal), ...common }
}

/** A VerifiedMelody's notes as arrange.js events. */
export const melodyEvents = (melody) => melody.notes.map(({ start, end, midi, lyric }) => (lyric ? { start, end, midi, lyric } : { start, end, midi }))

/** The arrangement with the agent's checks; see the comment at the top. */
export async function arrangeWithAgent(analysis, options = {}) {
  const { agent, onStage, onDetail, sendWords = true, limits = {}, ...arrangeOptions } = options
  if (!agent) return arrangeSong(analysis, arrangeOptions)
  ensembleOf(arrangeOptions.voicing ?? 'ttbb', arrangeOptions.melodyPart ?? 0)
  const started = Date.now()
  // The worker's hooks live as long as the worker: this job's usage is what they count from here.
  const usageBefore = agent.usage?.() ?? {}
  const { callMs, melodyMs, harmonyMs } = { ...LIMITS, ...agent.limits, ...limits }
  const prepared = draftMelody(analysis, { sendWords })
  if (!prepared) return null
  const { draft, context } = prepared

  onStage?.('melody_check')
  const melody = await checkMelody(draft, context, agent.melody, { callMs, stageMs: melodyMs })

  onStage?.('harmony_check')
  const harmony = await checkHarmony(context, melody, agent.harmony, { callMs, stageMs: harmonyMs })

  onStage?.('arrange')
  onDetail?.({ draft, melody, harmony })
  assertMelody(melody)
  const { result, beatChords, voices, solo } = composeParts({ melody: melodyEvents(melody), track: harmony.track, grid: context.grid, key: harmony.key }, arrangeOptions)

  const usage = usageSince(usageBefore, agent.usage?.() ?? {})
  return {
    ...result,
    agent: {
      enabled: true,
      models: agent.models ?? null,
      melody: melodyReport(melody, draft),
      harmony: harmonyReport(harmony),
      parts: checkParts(result, { voices, beatChords, solo }),
      usage: { ...usage, seconds: Math.round((Date.now() - started) / 1000) },
    },
  }
}

const CALLS_KEPT = 12 // per-call usage entries in the report (three attempts a stage, each possibly asked twice)

/** The usage counted between two readings of the hooks' `usage()` (running totals { inputTokens, outputTokens, count?, calls?: [{ n, … }] }). */
export function usageSince(before, after) {
  const calls = Array.isArray(after.calls) ? after.calls.filter((c) => c.n > (before.count ?? 0)).map(({ n: _n, ...c }) => c) : null
  return {
    inputTokens: (after.inputTokens ?? 0) - (before.inputTokens ?? 0),
    outputTokens: (after.outputTokens ?? 0) - (before.outputTokens ?? 0),
    ...(calls ? { calls: calls.slice(0, CALLS_KEPT) } : {}),
  }
}
