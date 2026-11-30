import { afterEach, describe, expect, it, vi } from 'vitest'
import { arrangeSong } from '../src/tabs/vocal/arrange/arrange.js'
import { draftMelody } from '../src/tabs/vocal/arrange/agent/draft.js'
import { AgentUnavailable } from '../src/tabs/vocal/arrange/agent/errors.js'
import { NEVER, scriptedModel } from '../src/tabs/vocal/arrange/agent/mockModel.js'
import { LIMITS, arrangeWithAgent } from '../src/tabs/vocal/arrange/agent/orchestrate.js'
import { MELODY_SYSTEM, renderMelodyPrompt } from '../src/tabs/vocal/arrange/agent/prompts.js'
import { checkArrangement, twinkle, wordsEachBeat } from './agentFixtures.js'

const noEdits = { edits: [], unsure: [{ ids: ['n9'], note: 'could be the backing singer' }], summary: 'Nothing to fix.' }
/** A harmony answer from the half-bars the model was sent: today's chord everywhere, but for `change(halfBar)` → fields. */
const chordsFromPrompt = (change = () => ({})) => (prompt) => {
  const view = JSON.parse(prompt.user.split('\n')[1])
  return {
    key: { name: 'C major', tonic: 0, minor: false, reason: 'phrases end on C' },
    halfBars: view.halfBars.map((h) => ({ bar: h.bar, half: h.half, chord: h.baseline, evidence: 'band', reason: 'heard', confidence: 0.9, melodyTone: null, ...change(h) })),
    unsure: [{ bar: 5, half: 0, note: 'G or Bdim' }],
    summary: 'Kept the band’s chords.',
  }
}
const withoutAgent = ({ agent: _agent, ...rest }) => rest

afterEach(() => {
  vi.useRealTimers()
})

describe('arranging with the agent: the melody', () => {
  it('writes an arrangement that passes every check arrangeSong’s does, with the agent’s report', async () => {
    const song = twinkle({ profiles: true })
    for (const [voicing, melodyPart] of [['ttbb', 0], ['satb', 0], ['tb', 0]]) {
      const stages = []
      const result = await arrangeWithAgent(song, { voicing, melodyPart, agent: scriptedModel({ melody: [noEdits] }), onStage: (id) => stages.push(id) })
      checkArrangement(result, song, { voicing, melodyPart })
      expect(stages[0]).toBe('melody_check')
      expect(stages.at(-1)).toBe('arrange')
      expect(result.agent).toMatchObject({ enabled: true, melody: { status: 'verified', attempts: 1, edits: 0, summary: 'Nothing to fix.' } })
      expect(result.agent.melody.unsure).toEqual([{ bar: 4, beat: 3, note: 'could be the backing singer' }])
      expect(result.agent.usage).toMatchObject({ inputTokens: 0, outputTokens: 0 })
      for (const field of ['key', 'shift', 'bpm', 'measures', 'lyrics', 'parts', 'musicXml']) expect(result).toHaveProperty(field)
    }
  })

  it('falls back to exactly today’s arrangement when the model is unavailable', async () => {
    const song = { ...twinkle({ profiles: true }), words: wordsEachBeat(['Twinkle', 'twinkle', 'little', 'star']) }
    const agent = scriptedModel({ melody: [new AgentUnavailable('no key', 'api')] })
    const result = await arrangeWithAgent(song, { voicing: 'solo_ttbb', agent })
    expect(result.agent.melody).toMatchObject({ status: 'fallback', reason: 'api', attempts: 1 })
    expect(withoutAgent(result)).toEqual(arrangeSong(song, { voicing: 'solo_ttbb' }))
  })

  it('without the words sent, places them by lyrics.js’s rule after the edits', async () => {
    const song = { ...twinkle(), words: wordsEachBeat(['Twinkle', 'twinkle', 'little', 'star']) }
    const agent = scriptedModel({ melody: [noEdits] })
    const result = await arrangeWithAgent(song, { voicing: 'ttbb', agent, sendWords: false })
    expect(agent.calls.melody[0].user).not.toContain('Twinkle')
    expect(result.agent.melody.status).toBe('verified')
    expect(withoutAgent(result)).toEqual(arrangeSong(song, { voicing: 'ttbb' }))
  })

  it('gives up on a model that never answers, on its own clock', async () => {
    vi.useFakeTimers()
    const song = twinkle()
    const pending = arrangeWithAgent(song, { voicing: 'ttbb', agent: scriptedModel({ melody: [NEVER] }) })
    await vi.advanceTimersByTimeAsync(LIMITS.callMs + 1)
    const result = await pending
    expect(result.agent.melody).toMatchObject({ status: 'fallback', reason: 'timeout' })
    expect(withoutAgent(result)).toEqual(arrangeSong(song, { voicing: 'ttbb' }))
  })

  it('aborts the request it stopped waiting for, and keeps the reason in the report', async () => {
    vi.useFakeTimers()
    let signal = null
    const agent = { melody: (prompt, schema, options) => ((signal = options.signal), new Promise(() => {})), harmony: async () => null }
    const pending = arrangeWithAgent(twinkle(), { voicing: 'ttbb', agent })
    await vi.advanceTimersByTimeAsync(LIMITS.callMs + 1)
    const result = await pending
    expect(signal.aborted).toBe(true)
    expect(result.agent.melody).toMatchObject({ status: 'fallback', reason: 'timeout', error: expect.stringMatching(/No answer in 190 s/) })

    vi.useRealTimers()
    const down = scriptedModel({ melody: [new AgentUnavailable('melody: HTTP 400 output_config.format: bad schema', 'api')] })
    expect((await arrangeWithAgent(twinkle(), { voicing: 'ttbb', agent: down })).agent.melody).toMatchObject({ reason: 'api', error: 'melody: HTTP 400 output_config.format: bad schema' })
  })

  it('reports each job’s own usage from hooks that count for the worker’s whole life', async () => {
    const totals = { inputTokens: 0, outputTokens: 0, count: 0, calls: [] }
    const counting = (step) => async () => {
      totals.inputTokens += 1000
      totals.outputTokens += 100
      totals.count += 1
      totals.calls = [...totals.calls, { n: totals.count, step, inputTokens: 1000, outputTokens: 100 }]
      return noEdits
    }
    const agent = { melody: counting('melody'), harmony: counting('harmony'), usage: () => ({ ...totals }), limits: { callMs: 5_000 } }
    const first = await arrangeWithAgent(twinkle(), { voicing: 'ttbb', agent })
    const second = await arrangeWithAgent(twinkle(), { voicing: 'ttbb', agent })
    for (const result of [first, second]) {
      expect(result.agent.usage).toMatchObject({ inputTokens: 1000, outputTokens: 100, calls: [{ step: 'melody', inputTokens: 1000, outputTokens: 100 }] })
    }
  })

  it('is plain arrangeSong without an agent', async () => {
    const song = twinkle()
    expect(await arrangeWithAgent(song, { voicing: 'tb' })).toEqual(arrangeSong(song, { voicing: 'tb' }))
    expect(await arrangeWithAgent({ notes: [], chords: [], bars: { beats: [], beatsPerBar: 4, firstDownbeat: 0 } }, { agent: scriptedModel() })).toBeNull()
  })

  it('checks the chords against the fixed melody, and reports on the parts', async () => {
    const song = { ...twinkle({ profiles: true }), words: wordsEachBeat(['Twinkle', 'twinkle', 'little', 'star']) }
    for (const voicing of ['ttbb', 'solo_ttbb']) {
      const stages = []
      const agent = scriptedModel({ melody: [noEdits], harmony: [chordsFromPrompt()] })
      const result = await arrangeWithAgent(song, { voicing, agent, onStage: (id) => stages.push(id) })
      expect(stages).toEqual(['melody_check', 'harmony_check', 'arrange'])
      expect(result.agent.harmony).toMatchObject({ status: 'verified', attempts: 1, key: 'C major', changes: [], unsure: [{ bar: 5, half: 0, note: 'G or Bdim' }] })
      // The band's own chords, confirmed: the same arrangement as without the agent.
      expect(withoutAgent(result)).toEqual(arrangeSong(song, { voicing }))
      expect(result.agent.parts).toEqual({ outOfRange: expect.any(Number), crossings: 0, parallels: expect.any(Number), incompleteStrongBeats: expect.any(Number) })
      if (voicing === 'ttbb') checkArrangement(result, song, { voicing, melodyPart: 0 })
    }
  })

  it('asks again with the gate’s failures when a chord contradicts the melody', async () => {
    const song = twinkle({ profiles: true })
    const clash = chordsFromPrompt((h) => (h.bar === 5 && h.half === 0 ? { chord: 'F', evidence: 'melody', reason: 'subdominant' } : {})) // under a held D
    const agent = scriptedModel({ melody: [noEdits], harmony: [clash, chordsFromPrompt()] })
    const result = await arrangeWithAgent(song, { voicing: 'ttbb', agent })
    expect(result.agent.harmony).toMatchObject({ status: 'verified', attempts: 2 })
    expect(agent.calls.harmony[1].user).toContain('[melodyStrong]')
    expect(agent.calls.harmony[1].user).toContain('Your chords were rejected')
  })

  it('changes the chords where the model’s verified pick differs, and says so', async () => {
    const song = twinkle({ profiles: true })
    // Bar 3's first half: the tune holds A over F; Am (A is its root) is a verified alternative.
    const toAm = chordsFromPrompt((h) => (h.bar === 3 && h.half === 0 ? { chord: 'Am', evidence: 'melody', reason: 'the tune holds A, its root' } : {}))
    const result = await arrangeWithAgent(song, { voicing: 'ttbb', agent: scriptedModel({ melody: [noEdits], harmony: [toAm] }) })
    expect(result.agent.harmony.status).toBe('verified')
    expect(result.agent.harmony.changes).toEqual([{ bar: 3, half: 0, from: 'F', to: 'Am', why: 'the tune holds A, its root' }])
    expect(result.musicXml).toContain('<kind text="m">minor</kind>')
  })

  it('still checks the chords when the melody check fell back, and falls back on its own clock', async () => {
    const song = twinkle({ profiles: true })
    const agent = scriptedModel({ melody: [new AgentUnavailable('down', 'api')], harmony: [chordsFromPrompt()] })
    const result = await arrangeWithAgent(song, { voicing: 'ttbb', agent })
    expect(result.agent.melody.status).toBe('fallback')
    expect(agent.calls.harmony).toHaveLength(1)
    expect(result.agent.harmony.status).toBe('verified')

    vi.useFakeTimers()
    const pending = arrangeWithAgent(song, { voicing: 'ttbb', agent: scriptedModel({ melody: [noEdits], harmony: [NEVER] }) })
    await vi.advanceTimersByTimeAsync(LIMITS.callMs + 1)
    const late = await pending
    expect(late.agent.harmony).toMatchObject({ status: 'fallback', reason: 'timeout' })
    expect(withoutAgent(late)).toEqual(arrangeSong(song, { voicing: 'ttbb' }))
  })

  it('skips the chord check without the beats’ profiles', async () => {
    const agent = scriptedModel({ melody: [noEdits] })
    const result = await arrangeWithAgent(twinkle(), { voicing: 'ttbb', agent })
    expect(result.agent.harmony).toMatchObject({ status: 'skipped' })
    expect(agent.calls.harmony).toHaveLength(0)
  })

  it('tells the model the song’s notes and words, never its name or its sound', () => {
    const song = { ...twinkle({ profiles: true }), words: wordsEachBeat(['Twinkle', 'twinkle', 'little', 'star']), title: 'Twinkle Twinkle Little Star' }
    const prompt = renderMelodyPrompt(draftMelody(song).draft)
    expect(prompt).not.toContain('Twinkle Twinkle')
    expect(prompt).not.toMatch(/chroma|profile|title|artist/i)
    expect(MELODY_SYSTEM).not.toMatch(/Twinkle/)
    expect(prompt).toMatchSnapshot()
    expect(renderMelodyPrompt(draftMelody(song).draft, 'Your edits were rejected:\n- [range] too wide')).toContain('[range] too wide')
  })
})
