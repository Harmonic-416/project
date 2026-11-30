import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { replayModel } from '../src/tabs/vocal/arrange/agent/mockModel.js'
import { arrangeWithAgent } from '../src/tabs/vocal/arrange/agent/orchestrate.js'

/**
 * The arranger agent on real songs, offline: each fixture's saved analysis
 * (`npm run once` with ANALYSIS=) and the model answers recorded for it
 * (`npm run replay -- … --agent` with AGENT_RECORD=), replayed. Skipped
 * unless AGENT_FIXTURES names a song's fixture folder, or a folder of
 * them (worker/arranger/README.md "Agent"); fixtures stay out of git
 * (they hold lyrics). Run from app/:
 *   AGENT_FIXTURES=../worker/arranger/fixtures npx vitest run tests/realSongAgent.test.js
 * AGENT_VOICING (default ttbb) and AGENT_SEND_WORDS=0 as the recording was made.
 */

const root = process.env.AGENT_FIXTURES ? resolve(process.env.AGENT_FIXTURES) : null
const songs = !root ? [] : existsSync(join(root, 'analysis.json')) ? [root] : existsSync(root) ? readdirSync(root).map((d) => join(root, d)).filter((d) => existsSync(join(d, 'analysis.json'))) : []
const voicing = process.env.AGENT_VOICING || 'ttbb'
const sendWords = process.env.AGENT_SEND_WORDS !== '0'

async function replay(dir) {
  const { notes, chords, bars, words, profiles } = JSON.parse(readFileSync(join(dir, 'analysis.json'), 'utf8'))
  const changed = []
  const load = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null)
  const agent = { ...replayModel(load, { onPromptChange: (name) => changed.push(name) }), models: { melody: 'replay', harmony: 'replay' } }
  const result = await arrangeWithAgent({ notes, chords, bars, words, profiles }, { voicing, agent, sendWords })
  return { result, changed, hasProfiles: Boolean(profiles?.length) }
}

describe.skipIf(!root)('the arranger agent on recorded real songs', () => {
  it('finds the fixtures', () => {
    expect(songs.length, `no <song>/analysis.json under ${root}`).toBeGreaterThan(0)
  })

  for (const dir of songs) {
    describe(dir.split('/').at(-1), () => {
      it('replays answers recorded for today’s prompts', async () => {
        const { changed } = await replay(dir)
        expect(changed, 'the draft, the prompt text or the gate changed since recording: re-record with AGENT_RECORD').toEqual([])
      })

      it('passes both gates, and writes parts with no voice out of range or crossing', async () => {
        const { result, hasProfiles } = await replay(dir)
        expect(result, 'no singing in this analysis').not.toBeNull()
        const { melody, harmony, parts } = result.agent
        expect(melody.status, JSON.stringify(melody.failures ?? melody.error ?? null)).toBe('verified')
        expect(harmony.status, JSON.stringify(harmony.failures ?? harmony.error ?? null)).toBe(hasProfiles ? 'verified' : 'skipped')
        expect(parts.outOfRange).toBe(0)
        expect(parts.crossings).toBe(0)
      })

      it('passes each gate at the first attempt (what the prompts are tuned for)', async () => {
        const { result, hasProfiles } = await replay(dir)
        expect(result.agent.melody.attempts).toBe(1)
        if (hasProfiles) expect(result.agent.harmony.attempts).toBe(1)
      })
    })
  }
})
