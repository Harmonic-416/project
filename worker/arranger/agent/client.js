import { AgentUnavailable } from '../../../app/src/tabs/vocal/arrange/agent/errors.js'

/**
 * The arranger agent's model hooks for the worker: the only file that
 * talks to the Anthropic API (@anthropic-ai/sdk, loaded only when the
 * agent is on). The app's agent code (app/src/tabs/vocal/arrange/agent/)
 * renders the prompts, applies and checks the answers; this sends them.
 *
 * Off unless ARRANGER_AGENT=1. The key is ANTHROPIC_API_KEY from the
 * worker's environment (~/.config/harmonic-arranger.env, loaded by
 * run.sh), passed to the client explicitly and never logged. Without it,
 * or without the SDK, agentHooks returns null and the worker arranges as
 * before. Each call: structured outputs (the step's JSON schema), the
 * frozen system prompt cached, a 90 s timeout, server-side fallbacks on a
 * refusal (AGENT_FALLBACKS=0 turns that off), one retry asking for a
 * shorter answer on max_tokens; any failure is thrown as AgentUnavailable
 * (reason 'api' | 'timeout' | 'refusal' | 'parse'), which the orchestrator
 * turns into today's arrangement for that stage.
 *
 * Environment: ARRANGER_AGENT, ANTHROPIC_API_KEY, AGENT_MELODY_MODEL
 * (default claude-opus-5-5), AGENT_HARMONY_MODEL (claude-sonnet-5-5),
 * AGENT_SEND_WORDS=0 (keep the lyrics from the API), AGENT_FALLBACKS=0,
 * AGENT_CALL_MS (each request's timeout, default 90000; the orchestrator's
 * per-answer and per-stage limits grow with it).
 */

export const MODELS = { melody: 'claude-opus-5-5', harmony: 'claude-sonnet-5-5' }
const EFFORT = { melody: 'high', harmony: 'medium' }
const CALL_MS = 90_000
const STAGE_MS = 240_000
const MAX_TOKENS = 16_000
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

/**
 * `{ melody, harmony, models, usage, sendWords }` for arrangeAudio's
 * `agent` option, or null when the agent is off or can't run. `env` and
 * `createClient` (→ an object with beta.messages.create, for tests) are
 * injectable.
 */
export async function agentHooks({ log = console.log, env = process.env, createClient = null } = {}) {
  if (env.ARRANGER_AGENT !== '1') return null
  if (!env.ANTHROPIC_API_KEY) {
    log('agent: ARRANGER_AGENT=1 but ANTHROPIC_API_KEY is not set; arranging without the agent')
    return null
  }
  let client
  let sdk = null
  try {
    if (createClient) client = await createClient()
    else {
      sdk = await import('@anthropic-ai/sdk')
      client = new sdk.default({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 })
    }
  } catch (err) {
    log('agent: the Anthropic SDK could not be loaded; arranging without the agent:', err.message)
    return null
  }
  const models = { melody: env.AGENT_MELODY_MODEL || MODELS.melody, harmony: env.AGENT_HARMONY_MODEL || MODELS.harmony }
  const fallbacks = env.AGENT_FALLBACKS !== '0'
  const callMs = Number(env.AGENT_CALL_MS) > 0 ? Number(env.AGENT_CALL_MS) : CALL_MS
  // One answer may take two requests (the shorter-answer retry); a stage, three answers within STAGE_MS, or one at least.
  const limits = { callMs: 2 * callMs + 10_000, melodyMs: Math.max(STAGE_MS, 2 * callMs + 10_000), harmonyMs: Math.max(STAGE_MS, 2 * callMs + 10_000) }
  // Running totals for the worker's life; the orchestrator reports each job's share (orchestrate.js's usageSince).
  const totals = { inputTokens: 0, outputTokens: 0, count: 0, calls: [] } // calls: the last 50 requests, numbered by `n`
  const isTimeout = (err) => (sdk?.APIConnectionTimeoutError && err instanceof sdk.APIConnectionTimeoutError) || err?.name === 'APIConnectionTimeoutError'

  const ask = (step) => async ({ system, user }, schema, { signal } = {}) => {
    const model = models[step]
    const request = (text) => ({
      model,
      max_tokens: MAX_TOKENS,
      output_config: { effort: EFFORT[step], format: { type: 'json_schema', schema } },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: text }],
      ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' } : {}),
    })
    let text = user
    let response
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = Date.now()
      try {
        response = await client.beta.messages.create(request(text), { timeout: callMs, ...(signal ? { signal } : {}) })
      } catch (err) {
        if (!signal?.aborted) log(`agent ${step}: request failed: ${err?.status ? `HTTP ${err.status} ` : ''}${err?.message ?? err}`)
        if (isTimeout(err)) throw new AgentUnavailable(`${step}: no answer in ${callMs / 1000} s`, 'timeout')
        throw new AgentUnavailable(`${step}: ${err?.status ? `HTTP ${err.status} ` : ''}${err?.message ?? err}`, 'api')
      }
      const u = response.usage ?? {}
      const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      totals.inputTokens += input
      totals.outputTokens += u.output_tokens ?? 0
      totals.count += 1
      totals.calls = [...totals.calls.slice(-49), { n: totals.count, step, model: response.model ?? model, inputTokens: input, cachedTokens: u.cache_read_input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, seconds: Math.round((Date.now() - started) / 100) / 10, stop: response.stop_reason }]
      log(`agent ${step}: ${response.model ?? model}, ${input} tokens in (${u.cache_read_input_tokens ?? 0} cached), ${u.output_tokens ?? 0} out, ${((Date.now() - started) / 1000).toFixed(1)} s, ${response.stop_reason}`)
      if (response.stop_reason === 'refusal') throw new AgentUnavailable(`${step}: declined (${response.stop_details?.category ?? 'no category'})`, 'refusal')
      if (response.stop_reason !== 'max_tokens') break
      text = `${user}\n\nYour last answer ran out of room. Answer shorter: fewer edits or changes, and a few words per reason.`
    }
    if (response.stop_reason === 'max_tokens') throw new AgentUnavailable(`${step}: the answer was cut off twice`, 'parse')
    const json = (response.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('')
    try {
      return JSON.parse(json)
    } catch {
      throw new AgentUnavailable(`${step}: the answer was not JSON`, 'parse')
    }
  }

  log(`agent: on (${models.melody} for the melody, ${models.harmony} for the chords${env.AGENT_SEND_WORDS === '0' ? ', words kept back' : ''})`)
  return { melody: ask('melody'), harmony: ask('harmony'), models, limits, usage: () => ({ ...totals }), sendWords: env.AGENT_SEND_WORDS !== '0' }
}
