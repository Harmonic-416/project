/**
 * The arranger's switches, read once from the environment (the worker's
 * ~/.config/harmonic-arranger.env). Every one is off when unset, so a
 * worker that was not given them arranges exactly as before:
 *
 *   ARRANGER_FRONT=separation   the separation-first front end: one
 *                               htdemucs_6s pass for singer, bass and band;
 *                               the tune from a singing pitch tracker
 *                               (ARRANGER_PITCH: rmvpe, the default, fcpe or
 *                               none for Basic Pitch on the singer); chords
 *                               from the band with the bass stem's root
 *   ARRANGER_TEXTURE=1          the a cappella texture back end (bass line
 *                               and rhythm cells) instead of block chords
 *   ARRANGER_SOLO=lyrics        the lyrics-first solo: when LRCLIB has synced
 *                               lyrics for this recording, the tune is one
 *                               note per syllable, timed by MMS forced
 *                               alignment (needs ARRANGER_FRONT=separation)
 */
export function arrangerConfig(env = process.env) {
  const frontEnd = String(env.ARRANGER_FRONT ?? '').toLowerCase() === 'separation' ? 'separation' : 'classic'
  const texture = env.ARRANGER_TEXTURE === '1' || String(env.ARRANGER_TEXTURE ?? '').toLowerCase() === 'true'
  const wantsSolo = String(env.ARRANGER_SOLO ?? '').toLowerCase() === 'lyrics'
  const warnings = []
  if (wantsSolo && frontEnd !== 'separation') warnings.push('ARRANGER_SOLO=lyrics needs ARRANGER_FRONT=separation (the singer’s f0): the solo stays the tracked tune')
  return { frontEnd, texture, solo: wantsSolo && frontEnd === 'separation' ? 'lyrics' : null, warnings }
}

/** One line for the log: which pipeline this worker runs. */
export const describeConfig = (c) => `front end ${c.frontEnd}, backing ${c.texture ? 'texture' : 'block chords'}, solo ${c.solo === 'lyrics' ? 'lyrics-first when LRCLIB has synced lyrics' : 'tracked tune'}`
