/**
 * Where the playhead line sits on the rendered score at any score time, and
 * the reverse questions a click asks (which step is under this x, which part
 * is under this y). Pure functions over plain numbers measured once per
 * render (see SheetMusicViewer.jsx), so they're unit-tested in Node.
 *
 * A step is one cursor stop of the score model (scoreModel.cursorTimestamps):
 *   { time, x, end }  — score seconds, the line's x there (px in the strip),
 *                        and the right edge of that step's bar.
 * Steps come in playing order, so with repeats x jumps back; time only grows.
 */

const EPS = 1e-6

/** Index of the last entry of the ascending `times` at or before `time`, or -1 before the first. */
export function stepAt(times, time) {
  let lo = 0
  let hi = times.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const t = typeof times[mid] === 'number' ? times[mid] : times[mid].time
    if (t <= time + EPS) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/**
 * The map the line glides along: the steps with runs at the same x collapsed
 * to their first (a multi-bar rest, or OSMD placing two stops together), so
 * the line moves through such a stretch instead of standing still and then
 * jumping. `duration` is the score's end, where the line reaches the last bar line.
 */
export function buildPlayheadMap(steps, duration = 0) {
  const keys = []
  for (const step of steps) {
    const last = keys[keys.length - 1]
    if (last && Math.abs(step.x - last.x) < 0.01) continue
    keys.push({ time: step.time, x: step.x, end: Math.max(step.x, step.end ?? step.x) })
  }
  return { keys, duration: Math.max(duration, keys.length ? keys[keys.length - 1].time : 0) }
}

const lerp = (a, b, f) => a + (b - a) * f
const clamp01 = (f) => Math.min(1, Math.max(0, f))

/**
 * The line's x at `time`: linear between consecutive stops, so it moves at
 * the music's pace (tempo changes included, since step times carry them).
 * Before a jump back (a repeat) it runs on to the bar line it repeats from;
 * after the last stop it runs to the final bar line by the score's end.
 * `stepped` (reduced motion) holds it at each stop instead of gliding.
 */
export function playheadX(map, time, { stepped = false } = {}) {
  const { keys, duration } = map
  if (!keys.length) return null
  const k = stepAt(keys, time)
  if (k < 0) return keys[0].x
  const a = keys[k]
  if (stepped) return a.x
  const b = keys[k + 1]
  if (!b) {
    const span = duration - a.time
    return span > EPS ? lerp(a.x, a.end, clamp01((time - a.time) / span)) : a.x
  }
  const f = clamp01((time - a.time) / Math.max(b.time - a.time, EPS))
  return b.x > a.x ? lerp(a.x, b.x, f) : lerp(a.x, a.end, f)
}

/**
 * The step a click at `x` points at: the last stop at or left of it, taken
 * from the first pass over the music that reaches that far (with repeats the
 * same bar is played more than once; a click means its first time).
 * Returns a step index into `steps` (not the collapsed map), or -1.
 */
export function stepAtX(steps, x) {
  let best = -1
  let runStart = 0
  for (let i = 0; i <= steps.length; i += 1) {
    const endOfRun = i === steps.length || (i > 0 && steps[i].x < steps[i - 1].x)
    if (!endOfRun) continue
    // steps[runStart .. i-1] move left to right.
    let candidate = -1
    for (let j = runStart; j < i; j += 1) if (steps[j].x <= x + EPS) candidate = j
    if (candidate >= 0) {
      const last = steps[i - 1]
      if (x <= Math.max(last.x, last.end ?? last.x)) return candidate
      if (best < 0) best = candidate
    }
    runStart = i
  }
  if (best >= 0) return best
  return steps.length ? 0 : -1
}

/**
 * The part whose staff is under `y`. `staves` are { partIndex, top, bottom }
 * (px, any order); a y between two staves goes to the nearer one, and one
 * more than `margin` px above the first or below the last is nobody's (-1).
 */
export function partAtY(staves, y, margin = 24) {
  let best = -1
  let bestDistance = Infinity
  for (const staff of staves) {
    const distance = y < staff.top ? staff.top - y : y > staff.bottom ? y - staff.bottom : 0
    if (distance < bestDistance) {
      best = staff.partIndex
      bestDistance = distance
    }
  }
  return bestDistance <= margin ? best : -1
}

/**
 * The onset after (`direction` 1) or before (-1) `current` among ascending,
 * de-duplicated `onsets`; stepping back from the first goes to 0 (the
 * beginning), stepping on from the last stays put. For arrow keys moving the start point.
 */
export function neighbourOnset(onsets, current, direction) {
  if (direction > 0) return onsets.find((t) => t > current + EPS) ?? current
  for (let i = onsets.length - 1; i >= 0; i -= 1) if (onsets[i] < current - EPS) return onsets[i]
  return 0
}

/**
 * For each step, the notes (indices into `notes`) sounding there: started at
 * or before it and not yet ended. Lets the viewer light the current notes
 * with one lookup per step change.
 */
export function soundingByStep(notes, times) {
  const out = times.map(() => [])
  notes.forEach((note, i) => {
    const endTime = note.time + note.duration - EPS
    for (let s = Math.max(0, note.step ?? stepAt(times, note.time)); s < times.length && times[s] < endTime; s += 1) {
      if (times[s] + EPS >= note.time) out[s].push(i)
    }
  })
  return out
}
