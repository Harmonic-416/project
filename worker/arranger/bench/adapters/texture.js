import { existsSync, readFileSync } from 'node:fs'
import { arrangeSong } from '../../../../app/src/tabs/vocal/arrange/arrange.js'
import { loadModels } from '../../models.js'
import * as baseline from './baseline.js'
import { fromBeats, scoreOrigin } from './baseline.js'

/**
 * Strategy B — the a cappella texture engine (app/src/tabs/vocal/arrange/
 * texture.js, bassLine.js, patterns.js, uppers.js): the baseline's front
 * end, untouched (the same models and arrangeAudio, or the saved analysis
 * with --analysis-from / --reuse-analysis), and arrangeSong with
 * `texture: true` (opt-in in production: ARRANGER_TEXTURE=1) as the back end. Contract
 * as in baseline.js. The models load only when an analysis has to be
 * computed, so back-end runs from a saved analysis take seconds.
 */

export const name = 'B-texture'

export async function setup({ cacheDir }) {
  return { cacheDir, models: null }
}

export async function run(ctx, args) {
  const reusing = (args.reuseAnalysis || false) && args.analysisFile && existsSync(args.analysisFile)
  if (!reusing && !ctx.models) ctx.models = await loadModels({ cacheDir: ctx.cacheDir })
  // The front end and its diagnostics exactly as the baseline's.
  const res = await baseline.run(ctx, { ...args, voicings: [] })
  const analysis = JSON.parse(readFileSync(args.analysisFile, 'utf8')) // written by baseline.run when it ran the models
  const origin = scoreOrigin(analysis)
  const toTime = fromBeats(analysis.bars.beats)
  const toSeconds = (q) => toTime(origin + q)
  const outputs = {}
  for (const voicing of args.voicings) {
    const t = Date.now()
    const result = arrangeSong(analysis, { voicing, title: args.title, texture: true })
    res.stages[`arrange:${voicing}`] = Date.now() - t
    outputs[voicing] = { musicXml: result.musicXml, melodyPart: result.melodyPart, transpose: result.shift, toSeconds, key: { tonic: result.key.tonic, minor: result.key.minor } }
  }
  return { stages: res.stages, outputs, diagnostics: res.diagnostics }
}
