import './ScorePlayhead.css'
import { beatFloor, buildPlayheadMap, pageTarget, playheadAt, revealTarget, soundingByStep, stepAt } from '../playback/playheadMap.js'

/**
 * The score's playhead: one thin vertical line across every staff of the
 * system being played, gliding continuously with the music the way
 * MuseScore's does. It replaced OSMD's cursor (a green box that jumped from
 * note to note on a timer scheduled per onset) — see SheetMusicViewer.jsx
 * for the ref API that drives it.
 *
 * - Geometry: after every render (a new score, or OSMD's autoResize on a
 *   window resize / rotation, which replaces every SVG element) OSMD's own
 *   cursor is walked once, hidden, to read where each cursor stop sits on the
 *   page and the span of its system; playback/playheadMap.js interpolates.
 * - Motion: while playing, every animation frame reads the clock it was
 *   given (the audible Transport time, playback/scoreClock.js) and moves
 *   the line with `transform` only, so a frame costs no layout and the line
 *   can never drift from the audio: it is recomputed from it every frame.
 * - Scrolling: the view pages to keep the line readable (playheadMap.js
 *   pageTarget / revealTarget), with its own short eased scroll. Scrolling
 *   by hand during playback wins: following resumes HAND_SCROLL_MS after the
 *   reader's last scroll.
 * - prefers-reduced-motion: the line steps once a beat and the view jumps
 *   instead of easing.
 * - Note cue (optional, on by default): the singer's notes under the line
 *   take its colour while it plays, so a learner who loses the line still
 *   sees which note is sounding. Practice marks (target / sung / missed) win.
 */

// How far (px) the line reaches past the top and bottom staff lines of its system.
const OVERHANG_PX = 6
// OSMD draws in units of 10 px at zoom 1; its cursor's box starts 1.5 units left of the
// notehead's x for both the default and the thin cursor (Cursor.updateWidthAndStyle).
const OSMD_UNIT_PX = 10
const OSMD_CURSOR_X_UNITS = 1.5
// After the reader scrolls during playback, the view is theirs this long (ms).
const HAND_SCROLL_MS = 2500
// A scroll position further than this (px) from where we last put it was the reader's.
const HAND_SCROLL_SLOP_PX = 2
const PAGE_SCROLL_MS = 450
// After a seek (or the jump of a loop / stop), how long (ms) the drawn time may stay pinned
// to it while the audible clock catches up: the Transport applies a jump `lookAhead` late.
const PIN_MS = 400
// The audible clock has caught up with a pinned time once it is this close (score s).
const PIN_ARRIVED_SECONDS = 0.25
// After a glide stops (pause), frames keep reading the clock until it holds still,
// so the line lands where the Transport paused (it pauses `lookAhead` ahead of the speaker).
const SETTLE_MS = 600

const LINE_CLASS = 'score-playhead'
const VISIBLE_CLASS = 'score-playhead--visible'
const EASING_CLASS = 'score-playhead--easing'
export const NOTE_CUE_CLASS = 'score-playhead-note'

const reducedMotionQuery =
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
const reducedMotion = () => Boolean(reducedMotionQuery?.matches)

const easeInOut = (f) => (f < 0.5 ? 4 * f * f * f : 1 - (-2 * f + 2) ** 3 / 2)

/**
 * Walk OSMD's cursor (hidden again afterwards) and record each stop's
 * anchor for playheadMap.js, in px within `container`'s scroll content.
 */
export function measureAnchors(osmd, timestamps, container) {
  const cursor = osmd?.cursor
  const element = cursor?.cursorElement
  if (!cursor || !element || !container) return []
  cursor.show()
  cursor.reset()
  // OSMD positions its cursor inside its own page <div>; the container's content box is our origin.
  const page = element.offsetParent ?? element.parentElement
  const pageBox = page.getBoundingClientRect()
  const box = container.getBoundingClientRect()
  const originX = pageBox.left - box.left - container.clientLeft + container.scrollLeft
  const originY = pageBox.top - box.top - container.clientTop + container.scrollTop
  const unit = OSMD_UNIT_PX * (osmd.Zoom || 1)
  const measureList = osmd.GraphicSheet?.MeasureList ?? []
  const anchors = []
  for (let i = 0; i < timestamps.length && !cursor.iterator.EndReached; i += 1) {
    const x = (parseFloat(element.style.left) || 0) + OSMD_CURSOR_X_UNITS * unit + originX
    const top = (parseFloat(element.style.top) || 0) + originY
    const bottom = top + (element.height || 0)
    const bar = measureList[cursor.iterator.CurrentMeasureIndex]?.find(Boolean)?.PositionAndShape
    const end = bar ? (bar.AbsolutePosition.x + bar.Size.width) * unit + originX : x
    anchors.push({ time: timestamps[i], x, top, bottom, end })
    cursor.next()
  }
  cursor.reset()
  cursor.hide()
  return anchors
}

/**
 * `noteElement(i)` returns the rendered <g> of scoreModel.notes[i] (for the
 * note cue). Returns the controller; call destroy() when the score goes.
 */
export function createScorePlayhead(container, { noteElement = () => null } = {}) {
  const line = document.createElement('div')
  line.className = LINE_CLASS
  line.setAttribute('aria-hidden', 'true')
  container.appendChild(line)

  let map = null
  let beats = []
  let cueTimes = [] // cursorTimestamps, for the note cue
  let cueNotes = [] // per stop: the singer's notes sounding there
  let lit = { step: -1, notes: [] }
  let noteCue = true
  let time = 0 // the score time the line shows
  let drawn = { x: null, top: null, height: null }
  let glide = null // { getTime, raf, token, settleUntil?, last? } while following a clock
  let pin = null // { time, until } after a jump while gliding
  const scroll = { anim: null, lastSet: null, handUntil: 0 }

  const ensureAttached = () => {
    if (line.parentElement !== container) container.appendChild(line)
  }

  const light = (step) => {
    const next = step >= 0 && noteCue ? (cueNotes[step] ?? []) : []
    if (step === lit.step && next === lit.notes) return
    for (const i of lit.notes) noteElement(i)?.classList.remove(NOTE_CUE_CLASS)
    for (const i of next) noteElement(i)?.classList.add(NOTE_CUE_CLASS)
    lit = { step, notes: next }
  }

  // The container's box, read only when it changes (measure, resize): reading it in a
  // frame after moving the line would force a layout.
  let size = { width: 0, height: 0, contentWidth: 0, contentHeight: 0 }
  const readSize = () => {
    size = {
      width: container.clientWidth,
      height: container.clientHeight,
      contentWidth: container.scrollWidth,
      contentHeight: container.scrollHeight,
    }
  }
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(readSize) : null
  resizeObserver?.observe(container)

  /** The line's place at score time `t` ({ x, top, bottom }), or null before a map. */
  const placeAt = (t) => (map ? playheadAt(map, reducedMotion() ? beatFloor(beats, t) : t) : null)

  /** Move the line to `place` (transform only; its height changes only between systems of different sizes). */
  const apply = (place, { ease = false } = {}) => {
    if (!place) return
    line.classList.toggle(EASING_CLASS, ease && !reducedMotion())
    const top = place.top - OVERHANG_PX
    const height = place.bottom - place.top + 2 * OVERHANG_PX
    if (height !== drawn.height) line.style.height = `${height}px`
    if (place.x !== drawn.x || top !== drawn.top) {
      line.style.transform = `translate3d(${place.x.toFixed(2)}px, ${top.toFixed(2)}px, 0)`
    }
    drawn = { x: place.x, top, height }
  }

  const draw = (t, options) => {
    time = t
    const place = placeAt(t)
    apply(place, options)
    return place
  }

  /** Where the view should be for the line at `place` (given the view's scroll now), or null where it is. */
  const scrollGoal = (place, view, { start = false } = {}) => {
    if (!place) return null
    const left = start ? 0 : pageTarget(place.x, view.left, size.width, size.contentWidth)
    const top = revealTarget(place.top, place.bottom, view.top, size.height, size.contentHeight)
    if (left == null && top == null) return null
    return { left: left ?? view.left, top: top ?? view.top }
  }
  const viewNow = () => ({ left: container.scrollLeft, top: container.scrollTop })

  const scrollTo = (goal, now, { instant = false, from = null } = {}) => {
    if (!goal) return
    if (instant || reducedMotion()) {
      container.scrollLeft = goal.left
      container.scrollTop = goal.top
      scroll.anim = null
      scroll.lastSet = { ...goal }
      return
    }
    scroll.anim = { from: from ?? viewNow(), to: goal, start: now }
  }

  /** One step of the eased scroll (writes only); false when there is none running. */
  const stepScroll = (now) => {
    const anim = scroll.anim
    if (!anim) return false
    const f = Math.min(1, (now - anim.start) / PAGE_SCROLL_MS)
    const e = easeInOut(f)
    const left = anim.from.left + (anim.to.left - anim.from.left) * e
    const top = anim.from.top + (anim.to.top - anim.from.top) * e
    container.scrollLeft = left
    container.scrollTop = top
    scroll.lastSet = { left, top }
    if (f >= 1) scroll.anim = null
    return true
  }

  /** True while the reader has the view: they moved it since we last did. */
  const readerHasView = (now) => {
    const last = scroll.lastSet
    if (
      last &&
      (Math.abs(container.scrollLeft - last.left) > HAND_SCROLL_SLOP_PX ||
        Math.abs(container.scrollTop - last.top) > HAND_SCROLL_SLOP_PX)
    ) {
      scroll.handUntil = now + HAND_SCROLL_MS
      scroll.anim = null
      scroll.lastSet = { left: container.scrollLeft, top: container.scrollTop }
    }
    return now < scroll.handUntil
  }

  // Outside playback (a seek, stop, wait mode's next note) one rAF loop runs just the eased scroll.
  let idleRaf = 0
  const runIdleScroll = () => {
    if (idleRaf || glide) return
    const tick = (now) => {
      idleRaf = 0
      if (glide) return
      // The reader scrolled (or a bar was picked on a scrolled strip) since our last write: the view is theirs.
      const last = scroll.lastSet
      if (
        scroll.anim &&
        last &&
        (Math.abs(container.scrollLeft - last.left) > HAND_SCROLL_SLOP_PX ||
          Math.abs(container.scrollTop - last.top) > HAND_SCROLL_SLOP_PX)
      ) {
        scroll.anim = null
        return
      }
      if (stepScroll(now)) idleRaf = requestAnimationFrame(tick)
    }
    idleRaf = requestAnimationFrame(tick)
  }

  const frame = (now) => {
    const g = glide
    if (!g) return
    // Reads first (the clock, the view's scroll), then writes: no forced layout in a frame.
    const handScroll = readerHasView(now)
    const view = viewNow()
    let t = g.getTime(now)
    if (pin) {
      if (Math.abs(t - pin.time) <= PIN_ARRIVED_SECONDS || now > pin.until) pin = null
      else t = pin.time
    }
    time = t
    const place = placeAt(t)
    if (!handScroll && !scroll.anim) scrollTo(scrollGoal(place, view), now, { from: view })
    apply(place)
    if (cueTimes.length) light(Math.max(0, stepAt(cueTimes, t)))
    if (!handScroll) stepScroll(now)
    if (g.settleUntil != null) {
      // Pausing: the clock stops moving once the speaker reaches the pause point.
      const still = g.last != null && Math.abs(t - g.last) < 1e-6
      g.stillFrames = still ? (g.stillFrames ?? 0) + 1 : 0
      if (g.stillFrames >= 3 || now > g.settleUntil) {
        stopGlide()
        return
      }
    }
    g.last = t
    g.raf = requestAnimationFrame(frame)
  }

  function stopGlide() {
    if (!glide) return
    cancelAnimationFrame(glide.raf)
    glide = null
    pin = null
    light(-1)
    if (scroll.anim) runIdleScroll()
  }

  return {
    /** Measure the rendered score again; `model` is its score model. */
    measure(osmd, model) {
      ensureAttached()
      const anchors = measureAnchors(osmd, model?.cursorTimestamps ?? [], container)
      map = anchors.length ? buildPlayheadMap(anchors, model?.duration ?? 0) : null
      beats = model?.beats ?? []
      cueTimes = model?.cursorTimestamps ?? []
      // Only the singer's part (on top): with every part shown, the others are dimmed already.
      const notes = model?.notes ?? []
      cueNotes = soundingByStep(notes, cueTimes).map((ids) => ids.filter((i) => notes[i].partIndex === 0))
      lit = { step: -1, notes: [] }
      drawn = { x: null, top: null, height: null }
      scroll.anim = null
      scroll.lastSet = null
      readSize()
      const place = draw(time)
      if (!glide) scrollTo(scrollGoal(place, viewNow(), { start: time <= 1e-6 }), performance.now(), { instant: true })
      return map
    },

    /** The score time `t` (seek, stop, a passage's start, wait mode's next note). */
    setTime(t, { ease = false } = {}) {
      const at = Math.max(0, Number(t) || 0)
      if (glide && glide.settleUntil == null) {
        // The audible clock shows a jump only `lookAhead` later; show it now.
        pin = { time: at, until: performance.now() + PIN_MS }
        draw(at)
        return
      }
      stopGlide()
      const place = draw(at, { ease })
      const goal = scrollGoal(place, viewNow(), { start: at <= 1e-6 })
      // The latest place wins: one already in view cancels a page turn still easing towards an
      // earlier one (picking bars stops playback at the old passage start, then moves here).
      if (!goal) scroll.anim = null
      scroll.lastSet = viewNow()
      scrollTo(goal, performance.now())
      runIdleScroll()
    },

    /**
     * Follow `getTime(frameTimestamp)` (score seconds) every frame until the
     * returned function is called. A new glide takes over from one still
     * running or settling.
     */
    glide(getTime) {
      if (typeof getTime !== 'function') return () => {}
      if (glide) cancelAnimationFrame(glide.raf)
      cancelAnimationFrame(idleRaf)
      idleRaf = 0
      const token = {}
      glide = { getTime, token, raf: 0 }
      // Hold the place last set (a seek, a passage start) until the audible clock reaches it:
      // the Transport applies a jump made just before starting only `lookAhead` later, so the
      // first frames of a count-in would otherwise show where it was before.
      pin = { time, until: performance.now() + PIN_MS }
      line.classList.remove(EASING_CLASS)
      scroll.lastSet = viewNow()
      glide.raf = requestAnimationFrame(frame)
      return () => {
        if (glide?.token !== token || glide.settleUntil != null) return
        glide.settleUntil = performance.now() + SETTLE_MS
      }
    },

    show() {
      ensureAttached()
      line.classList.add(VISIBLE_CLASS)
    },
    hide() {
      line.classList.remove(VISIBLE_CLASS)
    },

    /** Turn the note cue on or off (it lights only while playing). */
    setNoteCue(on) {
      noteCue = Boolean(on)
      if (!noteCue) light(-1)
    },

    /** The score time the line shows. */
    getTime: () => time,
    /** The line's element and current map, for tests and DEV tools. */
    getLine: () => line,
    getMap: () => map,

    destroy() {
      stopGlide()
      resizeObserver?.disconnect()
      cancelAnimationFrame(idleRaf)
      line.remove()
    },
  }
}
