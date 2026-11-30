import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import AgentNotice from '../src/tabs/vocal/components/AgentNotice.jsx'
import { agentSummary, harmonyReport, melodyReport } from '../src/tabs/vocal/arrange/agent/report.js'

const report = (melody, harmony) => ({ enabled: true, melody, harmony, parts: {}, usage: {} })
const verifiedMelody = { status: 'verified', attempts: 2, edits: 2, changes: [], unsure: [{ bar: 20, beat: 1, note: 'could be the backing singer' }] }
const verifiedHarmony = { status: 'verified', attempts: 1, key: 'C major', changes: [{ bar: 20, half: 1, from: 'F', to: 'Dm', why: 'the tune holds D' }], unsure: [{ bar: 12, half: 1, note: 'F or Dm' }] }

describe('what the Vocal tab says about the arranger agent', () => {
  it('counts the fixes and lists the spots to listen to, in bar order', () => {
    expect(agentSummary(report(verifiedMelody, verifiedHarmony))).toEqual({
      sentence: 'The melody and chords were checked by Harmonic’s arranger agent (2 fixes to the tune, 1 fix to the chords).',
      spots: ['Bar 12, second half: F or Dm', 'Bar 20, beat 1: could be the backing singer'],
    })
  })

  it('says when the fixes couldn’t be confirmed', () => {
    const fallback = { status: 'fallback', attempts: 3, edits: 0, changes: [], unsure: [] }
    expect(agentSummary(report(fallback, { ...fallback }))).toMatchObject({ sentence: expect.stringMatching(/couldn’t be confirmed, so the plain arrangement is shown/), spots: [] })
    expect(agentSummary(report(verifiedMelody, { ...fallback })).sentence).toMatch(/checked the melody; its fixes to the chords couldn’t be confirmed/)
    expect(agentSummary(report(verifiedMelody, { status: 'skipped' })).sentence).toMatch(/\(2 fixes to the tune\)/)
  })

  it('caps what is stored: 30 entries a list, 160 characters a note', () => {
    const long = 'a very long explanation '.repeat(20)
    const draft = { grid: { beatsPerBar: 4 }, notes: Array.from({ length: 50 }, (_, i) => ({ id: `n${i}`, start: i * 4 })), words: null }
    const melody = {
      status: 'fallback',
      attempts: 3,
      applied: Array.from({ length: 45 }, (_, i) => ({ op: 'drop', id: `n${i}`, bar: 1, beat: 1, reason: long })),
      unsure: Array.from({ length: 40 }, (_, i) => ({ ids: [`n${i}`], note: long })),
      failures: Array.from({ length: 35 }, () => ({ code: 'ops', message: long })),
      summary: long,
      reason: 'gate',
      error: long,
    }
    const report = melodyReport(melody, draft)
    expect(report.edits).toBe(45)
    for (const list of [report.changes, report.unsure, report.failures]) expect(list).toHaveLength(30)
    for (const text of [report.changes[0].why, report.unsure[0].note, report.failures[0].message, report.summary, report.error]) expect(text.length).toBeLessThanOrEqual(160)
    const harmony = harmonyReport({ status: 'verified', attempts: 1, keyName: 'C major', changes: Array.from({ length: 33 }, (_, i) => ({ bar: i, half: 0, from: 'C', to: 'Am', why: long })), unsure: Array.from({ length: 31 }, (_, i) => ({ bar: i, half: 1, note: long })) })
    expect(harmony.changes).toHaveLength(30)
    expect(harmony.unsure).toHaveLength(30)
    expect(harmony.changes[0].why.length).toBeLessThanOrEqual(160)
  })

  it('shows nothing without the agent', () => {
    expect(agentSummary(null)).toBeNull()
    expect(renderToStaticMarkup(createElement(AgentNotice, { agent: null }))).toBe('')
  })

  it('renders the sentence and a "Spots to listen to" list', () => {
    const html = renderToStaticMarkup(createElement(AgentNotice, { agent: report(verifiedMelody, verifiedHarmony) }))
    expect(html).toContain('checked by Harmonic’s arranger agent')
    expect(html).toContain('<summary>Spots to listen to (2)</summary>')
    expect(html).toContain('<li>Bar 20, beat 1: could be the backing singer</li>')
  })
})
