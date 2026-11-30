import { describe, expect, it } from 'vitest'
import { agentHooks } from '../../worker/arranger/agent/client.js'
import { AgentUnavailable } from '../src/tabs/vocal/arrange/agent/errors.js'
import { MELODY_EDITS_SCHEMA } from '../src/tabs/vocal/arrange/agent/schema.js'

// The worker's model client with a stand-in for the SDK: nothing here reaches the network, and the key is a placeholder.
const ENV = { ARRANGER_AGENT: '1', ANTHROPIC_API_KEY: 'placeholder-not-a-key' }
const reply = (json, extra = {}) => ({
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: typeof json === 'string' ? json : JSON.stringify(json) }],
  usage: { input_tokens: 100, cache_read_input_tokens: 2000, output_tokens: 300 },
  ...extra,
})
function fakeClient(responses) {
  const requests = []
  const client = {
    beta: {
      messages: {
        create: async (body, options) => {
          requests.push({ body, options })
          const next = responses[requests.length - 1]
          if (next instanceof Error) throw next
          return next
        },
      },
    },
  }
  return { requests, createClient: () => client }
}
const quiet = () => {}
const prompt = { system: 'SYSTEM', user: 'USER' }

describe('the worker’s model client', () => {
  it('is off unless ARRANGER_AGENT=1 and a key is set, and never logs the key', async () => {
    const logs = []
    const log = (...a) => logs.push(a.join(' '))
    expect(await agentHooks({ env: {}, log })).toBeNull()
    expect(await agentHooks({ env: { ARRANGER_AGENT: '1' }, log })).toBeNull()
    expect(logs.join('\n')).toMatch(/ANTHROPIC_API_KEY is not set/)
    const { createClient } = fakeClient([reply({ edits: [], unsure: [], summary: '' })])
    const hooks = await agentHooks({ env: ENV, log, createClient })
    await hooks.melody(prompt, MELODY_EDITS_SCHEMA)
    expect(logs.join('\n')).not.toContain(ENV.ANTHROPIC_API_KEY)
  })

  it('asks Opus for the melody with structured outputs, a cached system prompt, a timeout and fallbacks, and counts the tokens', async () => {
    const { requests, createClient } = fakeClient([reply({ edits: [], unsure: [], summary: 'ok' }), reply({ key: null })])
    const hooks = await agentHooks({ env: ENV, log: quiet, createClient })
    expect(hooks.models).toEqual({ melody: 'claude-opus-5-5', harmony: 'claude-sonnet-5-5' })
    expect(await hooks.melody(prompt, MELODY_EDITS_SCHEMA)).toEqual({ edits: [], unsure: [], summary: 'ok' })
    const { body, options } = requests[0]
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'high', format: { type: 'json_schema', schema: MELODY_EDITS_SCHEMA } },
      system: [{ type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'USER' }],
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })
    expect(body).not.toHaveProperty('thinking')
    expect(options).toEqual({ timeout: 90000 })
    await hooks.harmony(prompt, {})
    expect(requests[1].body).toMatchObject({ model: 'claude-sonnet-5-5', output_config: { effort: 'medium' } })
    expect(hooks.usage()).toMatchObject({ inputTokens: 4200, outputTokens: 600, count: 2 })
    expect(hooks.usage().calls).toEqual([
      { n: 1, step: 'melody', model: 'claude-opus-5-5', inputTokens: 2100, cachedTokens: 2000, outputTokens: 300, seconds: expect.any(Number), stop: 'end_turn' },
      { n: 2, step: 'harmony', model: 'claude-opus-5-5', inputTokens: 2100, cachedTokens: 2000, outputTokens: 300, seconds: expect.any(Number), stop: 'end_turn' },
    ])
    expect(hooks.limits).toEqual({ callMs: 190_000, melodyMs: 240_000, harmonyMs: 240_000 })
    expect(hooks.sendWords).toBe(true)
  })

  it('takes models, words, fallbacks and the timeout from the environment', async () => {
    const { requests, createClient } = fakeClient([reply({}), reply({})])
    const hooks = await agentHooks({ env: { ...ENV, AGENT_MELODY_MODEL: 'claude-sonnet-5-5', AGENT_HARMONY_MODEL: 'claude-opus-5-5', AGENT_SEND_WORDS: '0', AGENT_FALLBACKS: '0', AGENT_CALL_MS: '150000' }, log: quiet, createClient })
    await hooks.harmony(prompt, {})
    expect(requests[0].body.model).toBe('claude-opus-5-5')
    expect(requests[0].body).not.toHaveProperty('fallbacks')
    expect(requests[0].body).not.toHaveProperty('betas')
    expect(requests[0].options).toEqual({ timeout: 150000 })
    expect(hooks.limits).toEqual({ callMs: 310_000, melodyMs: 310_000, harmonyMs: 310_000 })
    await hooks.melody(prompt, {})
    expect(requests[1].body.model).toBe('claude-sonnet-5-5')
    expect(hooks.models).toEqual({ melody: 'claude-sonnet-5-5', harmony: 'claude-opus-5-5' })
    expect(hooks.sendWords).toBe(false)
  })

  it('passes the orchestrator’s abort signal to the request, so a stage that gave up stops paying for it', async () => {
    const { requests, createClient } = fakeClient([reply({ edits: [], unsure: [], summary: '' })])
    const hooks = await agentHooks({ env: ENV, log: quiet, createClient })
    const controller = new AbortController()
    await hooks.melody(prompt, {}, { signal: controller.signal })
    expect(requests[0].options).toEqual({ timeout: 90000, signal: controller.signal })
  })

  it('logs a failed request’s reason (never the key)', async () => {
    const logs = []
    const { createClient } = fakeClient([Object.assign(new Error('output_config.format.schema: unsupported keyword'), { status: 400 })])
    const hooks = await agentHooks({ env: ENV, log: (...a) => logs.push(a.join(' ')), createClient })
    await expect(hooks.melody(prompt, {})).rejects.toMatchObject({ reason: 'api', message: expect.stringMatching(/HTTP 400 output_config/) })
    expect(logs.join('\n')).toMatch(/agent melody: request failed: HTTP 400 output_config/)
    expect(logs.join('\n')).not.toContain(ENV.ANTHROPIC_API_KEY)
  })

  it('turns refusals, cut-off and broken answers, API errors and timeouts into AgentUnavailable', async () => {
    const reasonOf = async (responses) => {
      const { createClient } = fakeClient(responses)
      const hooks = await agentHooks({ env: ENV, log: quiet, createClient })
      try {
        await hooks.melody(prompt, {})
      } catch (err) {
        expect(err).toBeInstanceOf(AgentUnavailable)
        return err.reason
      }
      return 'answered'
    }
    expect(await reasonOf([reply('', { stop_reason: 'refusal', stop_details: { category: 'cyber' } })])).toBe('refusal')
    expect(await reasonOf([reply('not json')])).toBe('parse')
    expect(await reasonOf([reply('{"edits":', { stop_reason: 'max_tokens' }), reply('{"edits":', { stop_reason: 'max_tokens' })])).toBe('parse')
    expect(await reasonOf([Object.assign(new Error('overloaded'), { status: 529 })])).toBe('api')
    expect(await reasonOf([Object.assign(new Error('timed out'), { name: 'APIConnectionTimeoutError' })])).toBe('timeout')
  })

  it('asks once more for a shorter answer when one is cut off', async () => {
    const { requests, createClient } = fakeClient([reply('{"edits":', { stop_reason: 'max_tokens' }), reply({ edits: [], unsure: [], summary: '' })])
    const hooks = await agentHooks({ env: ENV, log: quiet, createClient })
    expect(await hooks.melody(prompt, {})).toEqual({ edits: [], unsure: [], summary: '' })
    expect(requests).toHaveLength(2)
    expect(requests[1].body.messages[0].content).toMatch(/^USER\n\n.*Answer shorter/s)
  })
})
