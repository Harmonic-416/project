import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import './SheetMusicViewer.css'
import { extractScoreModel } from '../notation/scoreModel.js'
import { scaleTempoMarks } from '../notation/tempoMarks.js'
import { buildPlayheadMap, partAtY, playheadX, soundingByStep, stepAt, stepAtX } from '../playback/playheadMap.js'

/**
 * Renders notation via OSMD with a playhead: a thin line that glides across
 * the music as it plays (like MuseScore's), plus note marking
 * (markNote/clearMarks) so playback and practice code can drive the score
 * without knowing anything about SVG rendering.
 *
 * The score is drawn as one long staff line inside a fixed-height strip
 * that scrolls sideways, keeping the playhead CURSOR_ANCHOR of the way in so
 * the upcoming bars stay in view.
 *
 * Playhead. After every render (a new score, or autoResize on window resize /
 * phone rotation, which replaces every SVG element) OSMD's own cursor is
 * walked once, hidden, to read where each cursor stop sits; playback/
 * playheadMap.js interpolates between those stops. The line is one element
 * moved with `transform`, so a frame costs no layout. Ref API:
 *   glide(getTime)  follow a clock (score seconds) every frame until the
 *                   returned function is called (or glide(null)); the line
 *                   moves continuously and the strip scrolls with it.
 *   setTime(t)      put the line at score time t (seek, stop, start point).
 *   next / reset / goToStep(step) / show / hide
 *                   step by cursor stop (wait mode), with a short slide.
 * With prefers-reduced-motion the line steps from note to note instead of gliding.
 *
 * `content` is a MusicXML string (see notation/loadNotation.js). Once
 * rendered, `onReady` receives the score model derived from what is on
 * screen (notation/scoreModel.js).
 *
 * `onNoteClick(noteIndex)` (an index into the score model's notes) fires when a
 * note, or the space right around one, is clicked; leave it out for a read-only score.
 *
 * `onAudition(target)` fires on a shift-click, or a long press on a touch
 * screen, anywhere on a staff: `target` is { noteIndex } for a note, else
 * { partIndex, step } (the part whose staff it was, and the cursor stop under it).
 *
 * `tempoFactor` (the tempo, F37) rescales the printed tempo marks so they
 * show the tempo being played; the score model keeps the written tempo.
 */
// Where the playhead sits in the strip, as a fraction of its width.
const CURSOR_ANCHOR = 0.3

/** Smaller notation on phone-width screens so a few bars fit across. */
function zoomFor(width) {
  if (width < 480) return 0.8
  if (width < 768) return 0.9
  return 1
}

// How far (px) from a note a tap still picks it, so small noteheads are easy to hit on a phone.
const NOTE_HIT_RADIUS = 22

// OSMD's cursor, kept hidden: walked once per render as the source of the playhead's
// positions. Type 1 (a thin line left of the notes) gives the x the line should sit at.
const MEASURING_CURSOR = { type: 1, color: '#128789', alpha: 1, follow: false }

// OSMD draws in units of 10 px at zoom 1.
const OSMD_UNIT_PX = 10
// How far the line reaches past the top and bottom staff lines.
const LINE_OVERHANG_PX = 8
// While the playhead is within this many px of where the strip should be, the strip
// tracks it exactly; further (a seek, a repeat, the start) it eases there instead.
const SCROLL_SNAP_PX = 24
// After the reader scrolls the strip by hand, playback leaves the scroll alone this long.
const HAND_SCROLL_MS = 1500
const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP_PX = 10
const PLAYHEAD_NOTE_CLASS = 'playhead-note'

const reducedMotionQuery =
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
const reducedMotion = () => Boolean(reducedMotionQuery?.matches)

/**
 * Walk OSMD's cursor once (it's hidden again afterwards) and record, for each
 * cursor stop, the line's x, the right edge of its bar, and the vertical span
 * of the staves — all in px within the strip's content.
 */
function measureSteps(osmd, timestamps) {
  const cursor = osmd.cursor
  const element = cursor?.cursorElement
  if (!cursor || !element) return null
  cursor.show()
  cursor.reset()
  // OSMD positions its cursor inside its page <div>; the strip's content box is our origin.
  const page = element.parentElement
  const originX = page?.offsetLeft ?? 0
  const originY = page?.offsetTop ?? 0
  const unit = OSMD_UNIT_PX * (osmd.Zoom || 1)
  const measureList = osmd.GraphicSheet?.MeasureList ?? []
  const steps = []
  let top = Infinity
  let bottom = -Infinity
  for (let i = 0; i < timestamps.length && !cursor.iterator.EndReached; i += 1) {
    const x = (parseFloat(element.style.left) || 0) + originX
    const y = (parseFloat(element.style.top) || 0) + originY
    top = Math.min(top, y)
    bottom = Math.max(bottom, y + (element.height || 0))
    const measure = measureList[cursor.iterator.CurrentMeasureIndex]?.find(Boolean)
    const box = measure?.PositionAndShape
    const end = box ? (box.AbsolutePosition.x + box.Size.width) * unit + originX : x
    steps.push({ time: timestamps[i], x, end })
    cursor.next()
  }
  cursor.reset()
  cursor.hide()

  // Each staff's band, for telling which part a click on the score was on.
  const instruments = osmd.Sheet?.Instruments ?? []
  const staves = []
  for (const system of osmd.GraphicSheet?.MusicPages?.[0]?.MusicSystems ?? []) {
    for (const line of system.StaffLines ?? []) {
      const partIndex = instruments.indexOf(line.ParentStaff?.ParentInstrument)
      const y = line.PositionAndShape?.AbsolutePosition?.y
      if (partIndex < 0 || !Number.isFinite(y)) continue
      staves.push({ partIndex, top: y * unit + originY, bottom: (y + (line.StaffHeight || 4)) * unit + originY })
    }
  }
  if (!Number.isFinite(top)) {
    top = 0
    bottom = 0
  }
  return { steps, top, bottom, staves }
}

const SheetMusicViewer = forwardRef(function SheetMusicViewer(
  { content, onReady, onError, onNoteClick, onAudition, tempoFactor = 1 },
  ref,
) {
  const containerRef = useRef(null)
  const osmdRef = useRef(null)
  const lineRef = useRef(null) // the playhead element
  const modelRef = useRef(null) // the rendered score's model
  const geometryRef = useRef(null) // { steps, map, staves, top, bottom } from measureSteps
  const soundingRef = useRef([]) // per step: note indices sounding there (playheadMap.soundingByStep)
  const litRef = useRef({ step: -1, notes: [] }) // the notes carrying PLAYHEAD_NOTE_CLASS, and for which step
  const apiRef = useRef(null) // the handle below, for the render path
  const remeasureRef = useRef(() => {})
  const stepRef = useRef(0) // the cursor stop the playhead is at
  const timeRef = useRef(0) // the score time the playhead shows
  const visibleRef = useRef(false)
  const glideRef = useRef(null) // { token, getTime, raf, lastFrame } while following a clock
  const scrollRef = useRef({ pos: 0, lastSet: null, handUntil: 0 }) // follow-scroll while gliding
  const sourceNotesRef = useRef([]) // OSMD Notes, aligned with scoreModel.notes
  const marksRef = useRef(new Map()) // note index -> Set of classes we added (re-applied after every render)
  const tempoFactorRef = useRef(tempoFactor) // re-applied to the tempo marks after every render
  const onNoteClickRef = useRef(onNoteClick)
  onNoteClickRef.current = onNoteClick
  const onAuditionRef = useRef(onAudition)
  onAuditionRef.current = onAudition
  const pressRef = useRef(null) // { timer, x, y, fired } for a touch long press

  useEffect(() => {
    tempoFactorRef.current = tempoFactor
    scaleTempoMarks(containerRef.current, tempoFactor)
  }, [tempoFactor])

  /** The rendered <g> for scoreModel.notes[noteIndex]; a new element after every render. */
  const noteElement = (noteIndex) => {
    const note = sourceNotesRef.current[noteIndex]
    return note ? osmdRef.current?.EngravingRules?.GNote(note)?.getSVGGElement?.() : null
  }

  /** The note nearest a click (within NOTE_HIT_RADIUS), as an index into scoreModel.notes, or -1. */
  const noteAt = (clientX, clientY) => {
    let best = -1
    let bestDistance = NOTE_HIT_RADIUS
    sourceNotesRef.current.forEach((_, i) => {
      const rect = noteElement(i)?.getBoundingClientRect()
      if (!rect || !rect.width) return
      const dx = Math.max(rect.left - clientX, 0, clientX - rect.right)
      const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom)
      const distance = Math.hypot(dx, dy)
      if (distance < bestDistance) {
        best = i
        bestDistance = distance
      }
    })
    return best
  }

  /** What an audition gesture at (clientX, clientY) points at, or null (off the staves). */
  const auditionTargetAt = (clientX, clientY) => {
    const noteIndex = noteAt(clientX, clientY)
    if (noteIndex >= 0) return { noteIndex }
    const container = containerRef.current
    const geometry = geometryRef.current
    if (!container || !geometry) return null
    const rect = container.getBoundingClientRect()
    const x = clientX - rect.left - container.clientLeft + container.scrollLeft
    const y = clientY - rect.top - container.clientTop + container.scrollTop
    const partIndex = partAtY(geometry.staves, y)
    const step = stepAtX(geometry.steps, x)
    return partIndex >= 0 && step >= 0 ? { partIndex, step } : null
  }

  const audition = (clientX, clientY) => {
    const target = auditionTargetAt(clientX, clientY)
    if (target) onAuditionRef.current?.(target)
    return Boolean(target)
  }

  const handleClick = (event) => {
    if (pressRef.current?.fired) {
      pressRef.current = null // the click that ends a long press
      return
    }
    if (event.shiftKey && onAuditionRef.current) {
      event.preventDefault()
      audition(event.clientX, event.clientY)
      return
    }
    if (!onNoteClickRef.current) return
    const index = noteAt(event.clientX, event.clientY)
    if (index >= 0) onNoteClickRef.current(index)
  }

  // Touch has no shift key: a long press auditions instead. Moving the finger
  // (scrolling the strip) cancels it.
  const cancelPress = () => {
    if (pressRef.current && !pressRef.current.fired) {
      clearTimeout(pressRef.current.timer)
      pressRef.current = null
    }
  }
  const handlePointerDown = (event) => {
    if (event.pointerType === 'mouse' || !onAuditionRef.current) return
    cancelPress()
    const { clientX, clientY } = event
    const press = { x: clientX, y: clientY, fired: false }
    press.timer = setTimeout(() => {
      if (audition(clientX, clientY)) {
        press.fired = true
        navigator.vibrate?.(10)
      } else {
        pressRef.current = null
      }
    }, LONG_PRESS_MS)
    pressRef.current = press
  }
  const handlePointerMove = (event) => {
    const press = pressRef.current
    if (press && !press.fired && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP_PX) {
      cancelPress()
    }
  }
  const handleContextMenu = (event) => {
    if (pressRef.current) event.preventDefault() // no "save image" sheet after a long press
  }

  // The reader scrolling the strip themselves (wheel / trackpad / finger) wins over follow-scroll for a moment.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    const onHand = () => {
      scrollRef.current.handUntil = performance.now() + HAND_SCROLL_MS
    }
    container.addEventListener('wheel', onHand, { passive: true })
    container.addEventListener('touchmove', onHand, { passive: true })
    return () => {
      container.removeEventListener('wheel', onHand)
      container.removeEventListener('touchmove', onHand)
    }
  }, [])

  useImperativeHandle(
    ref,
    () => {
      const ensureLine = () => {
        const container = containerRef.current
        if (!container) return null
        let line = lineRef.current
        if (!line) {
          line = document.createElement('div')
          line.className = 'sheet-music-viewer__playhead'
          line.setAttribute('aria-hidden', 'true')
          lineRef.current = line
        }
        if (line.parentElement !== container) container.appendChild(line)
        return line
      }

      /** Light the notes sounding at `step` (only while following a clock). */
      const light = (step) => {
        const next = step >= 0 ? (soundingRef.current[step] ?? []) : []
        for (const i of litRef.current.notes) noteElement(i)?.classList.remove(PLAYHEAD_NOTE_CLASS)
        for (const i of next) noteElement(i)?.classList.add(PLAYHEAD_NOTE_CLASS)
        litRef.current = { step, notes: next }
      }

      /** The strip's scroll that puts x at the anchor (the very start at time 0, part names included). */
      const scrollTargetFor = (x) => {
        const container = containerRef.current
        if (!container || x == null) return 0
        const max = Math.max(0, container.scrollWidth - container.clientWidth)
        return Math.min(max, Math.max(0, x - container.clientWidth * CURSOR_ANCHOR))
      }

      /** Draw the line at score time `time`; returns its x (or null with no geometry yet). */
      const draw = (time, { ease = false } = {}) => {
        const geometry = geometryRef.current
        const line = ensureLine()
        timeRef.current = time
        if (!geometry || !line) return null
        const x = playheadX(geometry.map, time, { stepped: reducedMotion() })
        if (x == null) return null
        line.classList.toggle('sheet-music-viewer__playhead--easing', ease && !reducedMotion())
        line.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`
        return x
      }

      /** Scroll the strip to the line (not while following a clock: the glide loop does that). */
      const scrollToLine = (x, { smooth = true, start = false } = {}) => {
        const container = containerRef.current
        if (!container) return
        const left = start ? 0 : scrollTargetFor(x)
        scrollRef.current.pos = left
        container.scrollTo({ left, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' })
      }

      const stopGlide = () => {
        const glide = glideRef.current
        if (!glide) return
        cancelAnimationFrame(glide.raf)
        glideRef.current = null
        light(-1)
      }

      const frame = (now) => {
        const glide = glideRef.current
        if (!glide) return
        const time = glide.getTime()
        const x = draw(time)
        const steps = geometryRef.current?.steps
        if (steps) {
          const step = Math.max(0, stepAt(steps, time))
          stepRef.current = step
          if (step !== litRef.current.step) light(step)
        }
        // Follow-scroll from the same clock: exact while close, eased after a jump.
        const container = containerRef.current
        const scroll = scrollRef.current
        if (container && x != null) {
          // The strip isn't where we last put it: the reader scrolled it (scrollbar drag, keys).
          if (scroll.lastSet != null && Math.abs(container.scrollLeft - scroll.lastSet) > 2) {
            scroll.handUntil = now + HAND_SCROLL_MS
          }
          if (now < scroll.handUntil) {
            scroll.pos = container.scrollLeft
            scroll.lastSet = null
          } else {
            const target = scrollTargetFor(x)
            const gap = target - scroll.pos
            const dt = Math.min(0.1, (now - (glide.lastFrame ?? now)) / 1000)
            scroll.pos =
              Math.abs(gap) <= SCROLL_SNAP_PX || reducedMotion() ? target : scroll.pos + gap * (1 - Math.exp(-dt * 8))
            if (Math.abs(container.scrollLeft - scroll.pos) >= 0.5) container.scrollLeft = scroll.pos
            scroll.lastSet = scroll.pos
          }
        }
        glide.lastFrame = now
        glide.raf = requestAnimationFrame(frame)
      }

      /** Follow `getTime` (score seconds) every frame. Returns a function that stops this glide only. */
      const glide = (getTime) => {
        stopGlide()
        if (typeof getTime !== 'function') return () => {}
        const token = {}
        const container = containerRef.current
        // Take over from any smooth scroll still running (a start point just set).
        if (container) container.scrollTo({ left: container.scrollLeft, behavior: 'instant' })
        scrollRef.current.pos = container?.scrollLeft ?? 0
        scrollRef.current.lastSet = null
        glideRef.current = { token, getTime, raf: 0, lastFrame: null }
        lineRef.current?.classList.remove('sheet-music-viewer__playhead--easing')
        glideRef.current.raf = requestAnimationFrame(frame)
        return () => {
          if (glideRef.current?.token === token) stopGlide()
        }
      }

      /** Put the line on cursor stop `target`, sliding there briefly. */
      const goToStep = (target) => {
        const steps = geometryRef.current?.steps ?? []
        const times = modelRef.current?.cursorTimestamps ?? []
        const last = Math.max(0, Math.min(steps.length, times.length) - 1)
        const step = Math.max(0, Math.min(Math.round(target) || 0, last))
        stepRef.current = step
        const x = draw(times[step] ?? 0, { ease: true })
        scrollToLine(x, { start: step === 0 })
      }

      const setTime = (time) => {
        const t = Math.max(0, Number(time) || 0)
        stepRef.current = Math.max(0, stepAt(modelRef.current?.cursorTimestamps ?? [], t))
        const x = draw(t)
        if (!glideRef.current) scrollToLine(x, { start: t <= 1e-6 })
      }

      const show = () => {
        visibleRef.current = true
        ensureLine()?.classList.add('sheet-music-viewer__playhead--visible')
        draw(timeRef.current)
      }

      const clearMarks = (className) => {
        for (const [noteIndex, classes] of marksRef.current) {
          const element = noteElement(noteIndex)
          for (const c of classes) {
            if (className && c !== className) continue
            element?.classList.remove(c)
            classes.delete(c)
          }
          if (!classes.size) marksRef.current.delete(noteIndex)
        }
      }

      // Measure the playhead's positions again after a render (a new score, or autoResize).
      remeasureRef.current = () => {
        const osmd = osmdRef.current
        const model = modelRef.current
        const line = ensureLine()
        if (!osmd || !model || !line) return
        const measured = measureSteps(osmd, model.cursorTimestamps)
        if (!measured) return
        geometryRef.current = { ...measured, map: buildPlayheadMap(measured.steps, model.duration) }
        line.style.top = `${measured.top - LINE_OVERHANG_PX}px`
        line.style.height = `${measured.bottom - measured.top + 2 * LINE_OVERHANG_PX}px`
        const x = draw(timeRef.current)
        if (glideRef.current) {
          for (const i of litRef.current.notes) noteElement(i)?.classList.add(PLAYHEAD_NOTE_CLASS)
        } else {
          scrollToLine(x, { smooth: false, start: timeRef.current <= 1e-6 })
        }
      }

      const api = {
        next: () => goToStep(stepRef.current + 1),
        reset: () => {
          stopGlide()
          goToStep(0)
        },
        /** Put the playhead on `step` (an index into scoreModel.cursorTimestamps). */
        goToStep,
        setTime,
        glide,
        /** Add/remove a CSS class on the rendered note for scoreModel.notes[noteIndex]. */
        markNote: (noteIndex, className, on = true) => {
          noteElement(noteIndex)?.classList.toggle(className, on)
          const classes = marksRef.current.get(noteIndex) ?? new Set()
          if (on) classes.add(className)
          else classes.delete(className)
          if (classes.size) marksRef.current.set(noteIndex, classes)
          else marksRef.current.delete(noteIndex)
        },
        /** Remove one mark class everywhere, or every mark when called without one. */
        clearMarks,
        show,
        hide: () => {
          visibleRef.current = false
          lineRef.current?.classList.remove('sheet-music-viewer__playhead--visible')
        },
        getOsmd: () => osmdRef.current,
        getContainer: () => containerRef.current,
      }
      apiRef.current = api
      return api
    },
    [],
  )

  useEffect(() => {
    if (!containerRef.current || !content) return undefined
    let cancelled = false
    const remeasure = () => remeasureRef.current()

    async function render() {
      if (!osmdRef.current) {
        osmdRef.current = new OpenSheetMusicDisplay(containerRef.current, {
          autoResize: true,
          drawTitle: false,
          drawComposer: false,
          drawLyricist: false,
          drawCredits: false,
          renderSingleHorizontalStaffline: true,
          followCursor: false,
          cursorsOptions: [MEASURING_CURSOR],
        })
        // The strip is one line tall; OSMD's default page margins would leave a band of blank space.
        osmdRef.current.EngravingRules.PageTopMargin = 1
        osmdRef.current.EngravingRules.PageBottomMargin = 1
        // Re-rendering (autoResize on window resize / phone rotation) replaces every SVG
        // element, so put the note marks back on the new ones, rescale the tempo marks,
        // and measure the playhead's positions again.
        const baseRender = osmdRef.current.render.bind(osmdRef.current)
        osmdRef.current.render = () => {
          baseRender()
          for (const [noteIndex, classes] of marksRef.current) noteElement(noteIndex)?.classList.add(...classes)
          scaleTempoMarks(containerRef.current, tempoFactorRef.current)
          remeasure()
        }
      }
      const osmd = osmdRef.current
      await osmd.load(content)
      if (cancelled) return
      marksRef.current.clear() // they belong to the previous score
      modelRef.current = null // nor is the previous score's playhead map any use
      geometryRef.current = null
      litRef.current = { step: -1, notes: [] }
      osmd.Zoom = zoomFor(containerRef.current.clientWidth)
      osmd.render()
      containerRef.current.scrollLeft = 0
      const sourceNotes = []
      const model = extractScoreModel(osmd, { sourceNotes })
      sourceNotesRef.current = sourceNotes
      modelRef.current = model
      soundingRef.current = soundingByStep(model.notes, model.cursorTimestamps)
      stepRef.current = 0
      timeRef.current = 0
      remeasure()
      apiRef.current?.show()
      onReady?.(model)
    }

    render().catch((err) => {
      if (cancelled) return
      console.error(err)
      onError?.(err)
    })
    return () => {
      cancelled = true
    }
  }, [content, onReady, onError])

  useEffect(
    () => () => {
      apiRef.current?.glide(null)
      clearTimeout(pressRef.current?.timer)
      osmdRef.current?.clear()
      osmdRef.current = null
      lineRef.current?.remove()
      lineRef.current = null
    },
    [],
  )

  return (
    <div
      className={`sheet-music-viewer${onNoteClick ? ' sheet-music-viewer--pickable' : ''}${onAudition ? ' sheet-music-viewer--auditionable' : ''}`}
      ref={containerRef}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={handleContextMenu}
    />
  )
})

export default SheetMusicViewer
