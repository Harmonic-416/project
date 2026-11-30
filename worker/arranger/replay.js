import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arrangeSong } from '../../app/src/tabs/vocal/arrange/arrange.js'
import { recordingModel, replayModel } from '../../app/src/tabs/vocal/arrange/agent/mockModel.js'
import { arrangeWithAgent } from '../../app/src/tabs/vocal/arrange/agent/orchestrate.js'
import { agentHooks } from './agent/client.js'
import { compareLines } from './agent/compare.js'

/**
 * Arrange again from what the models heard, saved by `npm run once` with
 * ANALYSIS=<file.json> — the arranger alone, in a second, to try a change
 * to arrange.js on a real song:
 *   npm run replay -- <analysis.json> [out.musicxml] [solo_ttbb|ttbb|satb|tb] [--agent | --agent=<fixtureDir>] [--all-chords]
 * --agent runs the arranger agent live (needs ANTHROPIC_API_KEY; costs a
 * few cents a song); --agent=<dir> replays its recorded answers offline.
 * AGENT_RECORD=<dir> saves each prompt and answer there (melody.1.json, …)
 * for replaying. With the agent, it prints what the agent changed against
 * the plain arranger: every melody edit, and the chords half-bar by
 * half-bar, baseline beside verified (--all-chords: every half-bar, not
 * just the changed ones). AGENT_SEND_WORDS=0 keeps the words out, live or
 * replayed (as the worker does).
 */
const args = process.argv.slice(2)
const agentFlag = args.find((a) => a === '--agent' || a.startsWith('--agent='))
const allChords = args.includes('--all-chords')
const [file, out = 'arrangement.musicxml', voicing = 'solo_ttbb'] = args.filter((a) => !a.startsWith('--'))
if (!file) {
  console.error('usage: npm run replay -- <analysis.json> [out.musicxml] [solo_ttbb|ttbb|satb|tb] [--agent | --agent=<fixtureDir>] [--all-chords]')
  process.exit(2)
}
const { title, notes, chords, bars, words, profiles } = JSON.parse(readFileSync(file, 'utf8'))
const analysis = { notes, chords, bars, words, profiles }

let agent = null
if (agentFlag === '--agent') {
  agent = await agentHooks({ log: console.log, env: { ...process.env, ARRANGER_AGENT: '1' } })
  if (!agent) {
    console.error('The agent can’t run: set ANTHROPIC_API_KEY (and install the worker’s packages).')
    process.exit(2)
  }
} else if (agentFlag) {
  const dir = agentFlag.slice('--agent='.length)
  const changed = []
  agent = {
    ...replayModel((name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null), { onPromptChange: (name) => changed.push(name) }),
    models: { melody: 'replay', harmony: 'replay' },
    sendWords: process.env.AGENT_SEND_WORDS !== '0',
    changed,
  }
}
if (process.env.AGENT_RECORD) {
  if (!agent) {
    console.error('AGENT_RECORD needs --agent (live) or --agent=<dir>: nothing would be recorded.')
    process.exit(2)
  }
  const dir = process.env.AGENT_RECORD
  mkdirSync(dir, { recursive: true })
  agent = recordingModel(agent, (name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2)))
  console.log(`recording each prompt and answer in ${dir}/`)
}

let detail = null
const result = agent ? await arrangeWithAgent(analysis, { voicing, title, agent, sendWords: agent.sendWords ?? true, onDetail: (d) => (detail = d) }) : arrangeSong(analysis, { voicing, title })
if (!result) throw new Error('No singing in this analysis.')
writeFileSync(out, result.musicXml)
console.log(`${out}: ${result.key.name}, moved ${result.shift} semitones, ${Math.round(result.bpm)} BPM, ${result.measures} bars`)
for (const part of result.parts) console.log(`  ${part.name}: ${part.events.length} notes, ${part.events.filter((e) => e.lyric).length} with words`)
if (result.agent) {
  if (detail) console.log(compareLines(detail, { all: allChords }).join('\n'))
  console.log(`Parts: ${JSON.stringify(result.agent.parts)}`)
  console.log(`Usage: ${JSON.stringify(result.agent.usage)}`)
  if (agent.changed?.length) console.log(`Note: ${agent.changed.join(', ')} were recorded for a different prompt (the draft, the prompt text or the gate changed since); their old answers were replayed. Re-record with AGENT_RECORD to see what the model says now.`)
  if (process.env.AGENT_REPORT) {
    writeFileSync(process.env.AGENT_REPORT, JSON.stringify(result.agent, null, 2))
    console.log(`the stored report (summary.agent) is in ${process.env.AGENT_REPORT}`)
  }
}
