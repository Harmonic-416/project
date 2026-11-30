import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import * as baseline from './baseline.js'

/**
 * Strategy A, the separation-first front end (docs/arranger-research.md
 * §2): one htdemucs_6s pass for the singer, the bass and the band; RMVPE
 * plus note segmentation for the tune (app/…/vocal/arrange/pitch.js);
 * chords from the band without singer or drums, with the bass stem's root
 * weighted up. arrangeSong is unchanged, so the gain is the front end's.
 *
 * The baseline adapter with arrangeAudio's `frontEnd: 'separation'` (what
 * the worker runs with ARRANGER_FRONT=separation). Two switches, for
 * telling the halves apart:
 *   ARRANGER_PITCH=none|fcpe|rmvpe   tune from Basic Pitch / FCPE / RMVPE (default)
 *   SEPARATION_HARMONY=song|band     chords from the whole song as before / the band (default)
 *
 * The bench doesn't measure memory, so this adapter samples the process's
 * RSS every 100 ms while a song runs and keeps each song's peak in
 * <out>/memory.json (the whole process: the models stay loaded).
 */

export const name = 'separation'

export async function setup(options) {
  const ctx = await baseline.setup(options)
  console.log(`[separation] pitch tracker: ${process.env.ARRANGER_PITCH || 'rmvpe'}; harmony from: ${process.env.SEPARATION_HARMONY || 'band'}`)
  return { ...ctx, pitch: true, setupRssMB: Math.round(process.memoryUsage().rss / 2 ** 20) }
}

export async function run(ctx, options) {
  let peak = process.memoryUsage().rss
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss)
  }, 100)
  try {
    return await baseline.run(ctx, options, { frontEnd: 'separation', harmonyFrom: process.env.SEPARATION_HARMONY || 'band' })
  } finally {
    clearInterval(timer)
    peak = Math.max(peak, process.memoryUsage().rss)
    if (options.analysisFile && !options.reuseAnalysis) {
      const file = join(dirname(dirname(options.analysisFile)), 'memory.json')
      const memory = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { unit: 'MiB, process RSS', setup: ctx.setupRssMB, songs: {} }
      memory.songs[basename(options.analysisFile, '.json')] = Math.round(peak / 2 ** 20)
      writeFileSync(file, `${JSON.stringify(memory, null, 1)}\n`)
    }
  }
}
