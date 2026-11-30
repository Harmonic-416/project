/**
 * Rhythm cells for an a cappella backing group, the way arrangers imitate
 * a band (Sharon & Bell, "A Cappella Arranging"; Duchan 2007): strings and
 * pads on "oo", a guitar's offbeat chops and strums on "jen/jin", brass
 * stabs on "bah/dat", the bass on "doom/dm". Each cell is a stretch of
 * `beats` beats with, for the bass and for each upper backing part (top
 * first), its notes as [onset, duration (sixteenths from the cell's
 * start), syllable, flag?]. The parts interlock: the top part's ostinato,
 * the middle parts' offbeats and the bass's downbeats fall in different
 * places, so the backing has a groove of its own instead of shadowing the
 * tune.
 *
 * Flags: 'hold' — a pad's note; the next note of the part, on the same
 * pitch and straight after it, is the same note held on (merged).
 * 'alt' — sung on a neighbouring chord tone of the part's pitch (the top
 * part's ostinato rocks between two chord tones).
 *
 * Styles: 'pad' (slow songs, and every song's first verse), 'lilt' (a slow
 * song's livelier sections: a "doo" on each beat over restated "oo"),
 * 'ostinato' (80–110 BPM: a "doo" riff over
 * offbeat "jen"), 'strum' ("jen/jin" strummed together), 'stab' ("bah/dat"
 * brass hits). The final chorus's homophony and the tag are not cells:
 * texture.js builds them from the tune.
 *
 * Pure; unit-tested in app/tests/arrangeTexture.test.js.
 */

export const STYLES = ['pad', 'lilt', 'ostinato', 'strum', 'stab']

// Four-beat cells (4/4, and 2/4 two bars at a time).
const FOUR = {
  pad: {
    bass: [[0, 8, 'doom'], [8, 8, 'doom']],
    top: [[0, 16, 'oo', 'hold']],
    middle: [[0, 16, 'oo', 'hold']],
    low: [[0, 16, 'oo', 'hold']],
  },
  lilt: {
    bass: [[0, 8, 'doom'], [8, 6, 'doom'], [14, 2, 'dm']],
    top: [[0, 4, 'doo'], [4, 4, 'doo', 'alt'], [8, 4, 'doo'], [12, 4, 'doo', 'alt']],
    middle: [[0, 8, 'oo'], [8, 8, 'oo']],
    low: [[0, 8, 'oo'], [8, 8, 'oo']],
  },
  ostinato: {
    bass: [[0, 6, 'dm'], [6, 2, 'dm'], [8, 6, 'dm'], [14, 2, 'dm']],
    top: [[0, 3, 'doo'], [3, 3, 'doo', 'alt'], [6, 2, 'dn'], [8, 3, 'doo'], [11, 3, 'doo', 'alt'], [14, 2, 'dn']],
    middle: [[2, 2, 'jen'], [6, 2, 'jen'], [10, 2, 'jen'], [14, 2, 'jen']],
    low: [[2, 2, 'jen'], [6, 2, 'jen'], [10, 2, 'jen'], [14, 2, 'jen']],
  },
  strum: {
    bass: [[0, 3, 'dm'], [3, 3, 'dm'], [6, 2, 'dm'], [8, 6, 'dm'], [14, 2, 'dm']],
    top: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [10, 2, 'jin'], [12, 2, 'jen'], [14, 2, 'jin']],
    middle: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [10, 2, 'jin'], [12, 2, 'jen'], [14, 2, 'jin']],
    low: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [10, 2, 'jin'], [12, 2, 'jen'], [14, 2, 'jin']],
  },
  stab: {
    bass: [[0, 4, 'dm'], [6, 2, 'dm'], [8, 4, 'dm'], [14, 2, 'dm']],
    top: [[0, 3, 'bah'], [6, 2, 'dat'], [10, 2, 'dat'], [12, 4, 'bah']],
    middle: [[0, 3, 'bah'], [6, 2, 'dat'], [10, 2, 'dat'], [12, 4, 'bah']],
    low: [[0, 3, 'bah'], [6, 2, 'dat'], [10, 2, 'dat'], [12, 4, 'bah']],
  },
}

// Three-beat cells (3/4): "doom – jen jen".
const THREE = {
  pad: {
    bass: [[0, 8, 'doom'], [8, 4, 'dm']],
    top: [[0, 12, 'oo', 'hold']],
    middle: [[0, 12, 'oo', 'hold']],
    low: [[0, 12, 'oo', 'hold']],
  },
  lilt: {
    bass: [[0, 8, 'doom'], [8, 4, 'dm']],
    top: [[0, 4, 'doo'], [4, 4, 'doo', 'alt'], [8, 4, 'doo']],
    middle: [[0, 4, 'doo'], [4, 8, 'oo']],
    low: [[0, 4, 'doo'], [4, 8, 'oo']],
  },
  ostinato: {
    bass: [[0, 6, 'doom'], [6, 2, 'dm'], [8, 4, 'dm']],
    top: [[0, 4, 'doo'], [4, 2, 'doo', 'alt'], [6, 2, 'dn'], [8, 4, 'doo']],
    middle: [[4, 2, 'jen'], [8, 2, 'jen'], [10, 2, 'jen']],
    low: [[4, 2, 'jen'], [8, 2, 'jen'], [10, 2, 'jen']],
  },
  strum: {
    bass: [[0, 6, 'dm'], [6, 2, 'dm'], [8, 4, 'dm']],
    top: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [8, 2, 'jen'], [10, 2, 'jin']],
    middle: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [8, 2, 'jen'], [10, 2, 'jin']],
    low: [[0, 2, 'jen'], [4, 2, 'jen'], [6, 2, 'jin'], [8, 2, 'jen'], [10, 2, 'jin']],
  },
  stab: {
    bass: [[0, 6, 'dm'], [8, 4, 'dm']],
    top: [[0, 3, 'bah'], [6, 2, 'dat'], [8, 3, 'bah']],
    middle: [[0, 3, 'bah'], [6, 2, 'dat'], [8, 3, 'bah']],
    low: [[0, 3, 'bah'], [6, 2, 'dat'], [8, 3, 'bah']],
  },
}

/** Any other meter: one beat's cell, bass on the beat and the uppers off it. */
function anyMeter(style, beats) {
  const each = (cell) => Array.from({ length: beats }, (_, b) => cell(b)).flat()
  const bass = [[0, 4 * Math.min(2, beats), 'doom'], ...(beats > 2 ? [[4 * Math.ceil(beats / 2), 4, 'dm']] : [])]
  if (style === 'pad' || style === 'lilt') {
    const hold = [[0, 4 * beats, 'oo', 'hold']]
    return { bass, top: hold, middle: hold, low: hold }
  }
  const off = each((b) => [[4 * b + 2, 2, style === 'stab' ? 'dat' : 'jen']])
  const top = style === 'ostinato' ? each((b) => [b % 2 ? [4 * b, 4, 'doo', 'alt'] : [4 * b, 4, 'doo']]) : off
  return { bass, top, middle: off, low: off }
}

/**
 * The cell for `style` in a meter of `beatsPerBar`, for `uppers` upper
 * parts: { beats, bass: notes, uppers: [notes per part, top first] }.
 * Two upper parts take the top part's line and the middle parts'; one
 * takes the middle parts'.
 */
export function cell(style, beatsPerBar, uppers) {
  if (!STYLES.includes(style)) throw new Error(`No such style: ${style}`)
  const four = beatsPerBar === 4 || beatsPerBar === 2 || beatsPerBar === 1
  const source = four ? FOUR[style] : beatsPerBar === 3 ? THREE[style] : anyMeter(style, beatsPerBar)
  const beats = four ? 4 : beatsPerBar
  const roles = uppers >= 3 ? ['top', ...Array(uppers - 2).fill('middle'), 'low'] : uppers === 2 ? ['top', 'low'] : uppers === 1 ? ['middle'] : []
  return { beats, bass: source.bass, uppers: roles.map((r) => source[r]) }
}
