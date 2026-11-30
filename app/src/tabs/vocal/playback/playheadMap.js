/**
 * Where the score playhead (a thin line, like MuseScore's) sits at any score
 * time. Pure functions over plain numbers measured once per render (see
 * components/scorePlayhead.js), so the whole mapping is unit-tested in Node.
 *
 * An anchor is one cursor stop of the score model (scoreModel.cursorTimestamps):
 *   { time, x, top, bottom, end }
 * score seconds; the line's x there (px in the score's scroll content, on the
 * notehead); the vertical span of that stop's system (every staff in it); and
 * the right edge of its bar. Every part's onsets and rests are stops, so a
 * held note or a rest in one part still has the other parts' stops to glide
 * between, and a bar of silence has its own rest stop.
 *
 * Anchors come in playing order, so with repeats x jumps back; time only
 * grows. Tempo changes are already in the times (scoreModel honours the
 * tempo at every stop); the playback-speed control never touches them,
 * because it scales the Transport, and score time is read off the Transport
 * (playback/scoreClock.js).
 */

const EPS = 1e-6
// Two stops this close (px) are one place on the page: OSMD puts a whole-bar rest's stop
// and the next voice's stop together, and a multi-bar rest has one x for all its bars.
const SAME_PLACE_PX = 0.5
// Stops whose system tops differ by more than this (px) are on different systems.
const SAME_SYSTEM_PX = 1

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

const sameSystem = (a, b) => Math.abs((a.top ?? 0) - (b.top ?? 0)) <= SAME_SYSTEM_PX

/**
 * The map the line glides along. Runs of stops at one place collapse to their
 * first, so the line moves through such a stretch at the music's pace instead
 * of standing still and then jumping. `duration` is the score's end, by which
 * the line reaches the last bar line.
 */
export function buildPlayheadMap(anchors, duration = 0) {
  const keys = []
  for (const anchor of anchors) {
    const last = keys[keys.length - 1]
    if (last && Math.abs(anchor.x - last.x) < SAME_PLACE_PX && sameSystem(anchor, last)) continue
    if (last && anchor.time <= last.time + EPS) continue // a stop with no time of its own
    keys.push({
      time: anchor.time,
      x: anchor.x,
      top: anchor.top ?? 0,
      bottom: anchor.bottom ?? anchor.top ?? 0,
      end: Math.max(anchor.x, anchor.end ?? anchor.x),
    })
  }
  return { keys, duration: Math.max(duration, keys.length ? keys[keys.length - 1].time : 0) }
}

const lerp = (a, b, f) => a + (b - a) * f
const clamp01 = (f) => Math.min(1, Math.max(0, f))

/**
 * The line at score time `time`: { x, top, bottom, index } (index into
 * map.keys), or null for an empty map.
 *
 * Between two stops on one system it moves linearly, so its speed on the page
 * follows the music's pace exactly and never steps. When the next stop is on
 * the next system (a system break), or back to the left (a repeat), the line
 * runs on to the right edge of the current bar instead and jumps when the
 * next stop's time comes. After the last stop it runs to the final bar line
 * by the score's end. Before the first stop (a count-in) it waits there.
 */
export function playheadAt(map, time) {
  const { keys, duration } = map
  if (!keys.length) return null
  const k = stepAt(keys, time)
  const a = keys[Math.max(0, k)]
  const at = (x) => ({ x, top: a.top, bottom: a.bottom, index: Math.max(0, k) })
  if (k < 0) return at(a.x)
  const b = keys[k + 1]
  if (!b) {
    const span = duration - a.time
    return at(span > EPS ? lerp(a.x, a.end, clamp01((time - a.time) / span)) : a.x)
  }
  const f = clamp01((time - a.time) / Math.max(b.time - a.time, EPS))
  const glidesOn = sameSystem(a, b) && b.x >= a.x
  return at(glidesOn ? lerp(a.x, b.x, f) : lerp(a.x, a.end, f))
}

/**
 * `time` held to the beat it falls in: the stepped playhead for
 * prefers-reduced-motion, which moves once a beat instead of gliding.
 * `beats` are the score model's { time } beat grid, ascending.
 */
export function beatFloor(beats, time) {
  const i = stepAt(beats, time)
  return i < 0 ? time : beats[i].time
}

/**
 * For each stop, the notes (indices into `notes`) sounding there: started at
 * or before it and not yet ended. One lookup per stop change lights the
 * notes under the line.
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

/**
 * Where to scroll so the line stays readable, along one axis, or null to stay.
 *
 * Sideways the view pages, the way MuseScore's continuous view does: the line
 * crosses the visible music, and once it passes `turnAt` of the width (or is
 * out of view) the view moves so the line sits at `lead`, leaving the coming
 * bars in sight. Down the page (several systems) the active system is kept
 * whole on screen.
 *
 *   x-axis: pageTarget(x, scroll, size, content)
 *   y-axis: revealTarget(top, bottom, scroll, size, content)
 */
export function pageTarget(x, scroll, size, content, { lead = 0.2, turnAt = 0.8 } = {}) {
  const max = Math.max(0, content - size)
  if (x >= scroll + size * 0.02 && x <= scroll + size * turnAt) return null
  const target = Math.min(max, Math.max(0, x - size * lead))
  return Math.abs(target - scroll) < 1 ? null : target
}

export function revealTarget(top, bottom, scroll, size, content, margin = 12) {
  const max = Math.max(0, content - size)
  if (top - margin >= scroll && bottom + margin <= scroll + size) return null
  const target = Math.min(max, Math.max(0, top - margin))
  return Math.abs(target - scroll) < 1 ? null : target
}
