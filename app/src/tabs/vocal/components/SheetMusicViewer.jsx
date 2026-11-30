import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import './SheetMusicViewer.css'
import { extractScoreModel } from '../notation/scoreModel.js'
import { scaleTempoMarks } from '../notation/tempoMarks.js'
import { barAtX, selectionLabel } from '../practice/barSelection.js'
import { stepAt } from '../playback/playheadMap.js'
import { createScorePlayhead } from './scorePlayhead.js'

/**
 * Renders notation via OSMD with a playhead (scorePlayhead.js: a thin line
 * that glides across the system as the music plays, like MuseScore's) and
 * exposes a small imperative API for it plus note marking
 * (markNote/clearMarks), so playback and practice code can drive the score
 * without knowing anything about SVG rendering:
 *   glide(getTime)   follow a clock (score seconds) every frame until the
 *                    returned function is called (playback/useMidiPlayback.js)
 *   setTime(t)       put the line at score time t (seek, stop, a passage start)
 *   next / reset / goToStep(step)
 *                    step by cursor stop with a short slide (Wait for me)
 *   show / hide
 *
 * The score is drawn as one long staff line inside a fixed-height strip
 * that scrolls sideways; the playhead pages it along, leaving the upcoming
 * bars in view. OSMD's own cursor stays hidden: it is only walked to measure
 * where the line goes. Its followCursor is off because it uses
 * scrollIntoView, which also scrolls the page itself on phones.
 *
 * `content` is a MusicXML string (see notation/loadNotation.js). Once
 * rendered, `onReady` receives the score model derived from what is on
 * screen (notation/scoreModel.js).
 *
 * `tempoFactor` (the tempo, F37) rescales the printed tempo marks so they
 * show the tempo being played; the score model keeps the written tempo.
 *
 * `noteCue` lights the singer's notes under the line while it plays.
 *
 * Bars are picked on the score itself (change: add-vocal-segment-library):
 * with `selectable`, a click or tap on a bar calls `onBarTap(number, {
 * extend })` (extend with Shift held), and a mouse drag across bars calls
 * `onBarDrag(anchor, number)` — a touch drag stays the strip's sideways
 * scroll. `selection` ({ first, last } printed bar numbers) is shaded on the
 * score with its range named, and the bar under the mouse is lit, so the
 * score says it can be clicked. `bars` is the score model's bars, whose
 * `sourceIndex` finds each one's box on screen.
 */
// Notes of the parts you aren't singing, when all parts are shown (see SheetMusicViewer.css).
const OTHER_PART_CLASS = 'sheet-note--other-part'

// OSMD lays out in units of 10 px at zoom 1.
const OSMD_UNIT_PX = 10
// A pointer that moves further than this between down and up was scrolling, not tapping.
const TAP_SLOP_PX = 8
const NO_BARS = []

/**
 * Each bar's horizontal extent in the strip's scrolling content (px), in
 * score order: [{ number, left, right }]. Read off OSMD's laid-out measures,
 * offset by where its drawing sits in the strip. Empty before a render or
 * for bars without a printed measure.
 */
function measureBarBoxes(osmd, container, bars) {
  const measures = osmd?.GraphicSheet?.MeasureList
  const drawing = container?.querySelector('svg, canvas')
  if (!measures || !drawing || !bars.length) return []
  const box = container.getBoundingClientRect()
  const offset = drawing.getBoundingClientRect().left - box.left - container.clientLeft + container.scrollLeft
  const unit = OSMD_UNIT_PX * (osmd.Zoom || 1)
  const boxes = []
  for (const bar of bars) {
    const shape = measures[bar.sourceIndex]?.[0]?.PositionAndShape
    if (!shape) continue
    const x = shape.AbsolutePosition?.x ?? 0
    boxes.push({ number: bar.number, left: offset + (x + (shape.BorderLeft ?? 0)) * unit, right: offset + (x + (shape.BorderRight ?? 0)) * unit })
  }
  return boxes
}

/** A positioned layer of the strip (the selection shade, the hover light), created on first use. */
function layer(container, className) {
  let element = container.querySelector(`:scope > .${className}`)
  if (!element) {
    element = document.createElement('div')
    element.className = className
    element.setAttribute('aria-hidden', 'true')
    container.appendChild(element)
  }
  return element
}

/** Place `element` over bars first..last, or hide it. */
function cover(element, boxes, first, last, height) {
  const from = boxes.find((b) => b.number === first)
  const to = [...boxes].reverse().find((b) => b.number === last)
  if (!from || !to || to.right <= from.left) {
    element.hidden = true
    return
  }
  element.hidden = false
  element.style.left = `${from.left}px`
  element.style.width = `${to.right - from.left}px`
  element.style.height = `${height}px`
}

/** Smaller notation on phone-width screens so a few bars fit across. */
function zoomFor(width) {
  if (width < 480) return 0.8
  if (width < 768) return 0.9
  return 1
}

const SheetMusicViewer = forwardRef(function SheetMusicViewer(
  {
    content,
    onReady,
    onError,
    tempoFactor = 1,
    noteCue = true,
    bars = NO_BARS,
    selection = null,
    selectable = false,
    onBarTap,
    onBarDrag,
  },
  ref,
) {
  const containerRef = useRef(null)
  const osmdRef = useRef(null)
  const playheadRef = useRef(null) // scorePlayhead.js controller
  const modelRef = useRef(null) // the rendered score's model, for the playhead's stops
  const stepRef = useRef(0) // the cursor stop the playhead is at (next / goToStep)
  const sourceNotesRef = useRef([]) // OSMD Notes, aligned with scoreModel.notes
  const marksRef = useRef(new Map()) // note index -> Set of classes we added (re-applied after every render)
  const tempoFactorRef = useRef(tempoFactor) // re-applied to the tempo marks after every render
  const othersRef = useRef([]) // note indexes of the other parts, dimmed so the singer's own line stands out
  const [renders, setRenders] = useState(0) // bumped after every OSMD render, so the selection shade is redrawn on the new layout

  useEffect(() => {
    tempoFactorRef.current = tempoFactor
    scaleTempoMarks(containerRef.current, tempoFactor)
  }, [tempoFactor])

  /** The rendered <g> for scoreModel.notes[noteIndex]; a new element after every render. */
  const noteElement = (noteIndex) => {
    const note = sourceNotesRef.current[noteIndex]
    return note ? osmdRef.current?.EngravingRules?.GNote(note)?.getSVGGElement?.() : null
  }

  const playhead = () => {
    if (!playheadRef.current && containerRef.current) {
      playheadRef.current = createScorePlayhead(containerRef.current, { noteElement })
    }
    return playheadRef.current
  }

  useEffect(() => {
    playhead()?.setNoteCue(noteCue)
  }, [noteCue])

  useImperativeHandle(
    ref,
    () => {
      const times = () => modelRef.current?.cursorTimestamps ?? []
      /** Put the playhead on cursor stop `target`, sliding there briefly. */
      const goToStep = (target) => {
        const last = Math.max(0, times().length - 1)
        stepRef.current = Math.max(0, Math.min(Math.round(target) || 0, last))
        playhead()?.setTime(times()[stepRef.current] ?? 0, { ease: true })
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
      return {
        next: () => goToStep(stepRef.current + 1),
        reset: () => {
          stepRef.current = 0
          playhead()?.setTime(times()[0] ?? 0)
        },
        /** Put the playhead on `step` (an index into scoreModel.cursorTimestamps). */
        goToStep,
        /** Put the playhead at score time `time` (seconds). */
        setTime: (time) => {
          stepRef.current = Math.max(0, stepAt(times(), time))
          playhead()?.setTime(time)
        },
        /** Follow `getTime` (score seconds) every frame; returns the function that stops it. */
        glide: (getTime) => playhead()?.glide(getTime) ?? (() => {}),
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
        show: () => playhead()?.show(),
        hide: () => playhead()?.hide(),
        getOsmd: () => osmdRef.current,
        getContainer: () => containerRef.current,
      }
    },
    [],
  )

  useEffect(() => {
    if (!containerRef.current || !content) return undefined
    let cancelled = false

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
          // Every bar numbered (OSMD's default is every other one): bars are what a singer picks and what feedback names.
          measureNumberInterval: 1,
        })
        // The strip is one line tall; OSMD's default page margins would leave a band of blank space.
        osmdRef.current.EngravingRules.PageTopMargin = 1
        osmdRef.current.EngravingRules.PageBottomMargin = 1
        // Singers read the words more than the notes: lyrics a size up from OSMD's 2.
        osmdRef.current.EngravingRules.LyricsHeight = 2.5
        // Re-rendering (autoResize on window resize / phone rotation) replaces every SVG
        // element, so put the note marks back on the new ones and rescale the tempo marks.
        // The playhead's stops move too, so it measures them again.
        const baseRender = osmdRef.current.render.bind(osmdRef.current)
        osmdRef.current.render = () => {
          baseRender()
          for (const [noteIndex, classes] of marksRef.current) noteElement(noteIndex)?.classList.add(...classes)
          for (const noteIndex of othersRef.current) noteElement(noteIndex)?.classList.add(OTHER_PART_CLASS)
          scaleTempoMarks(containerRef.current, tempoFactorRef.current)
          if (modelRef.current) playhead()?.measure(osmdRef.current, modelRef.current)
          setRenders((n) => n + 1)
        }
      }
      const osmd = osmdRef.current
      await osmd.load(content)
      if (cancelled) return
      marksRef.current.clear() // they belong to the previous score
      modelRef.current = null // nor are the previous score's playhead stops any use
      // A part name only tells parts apart; on a one-part score it just costs a phone a bar of width.
      const severalParts = (osmd.Sheet?.Instruments?.length ?? 1) > 1
      osmd.EngravingRules.RenderPartNames = severalParts
      osmd.EngravingRules.RenderPartAbbreviations = severalParts
      osmd.Zoom = zoomFor(containerRef.current.clientWidth)
      osmd.render()
      containerRef.current.scrollLeft = 0
      const sourceNotes = []
      const model = extractScoreModel(osmd, { sourceNotes })
      sourceNotesRef.current = sourceNotes
      // With every part on screen, the singer's (part 0, on top) stays black and the rest step back.
      othersRef.current = model.partNames.length > 1 ? model.notes.flatMap((n, i) => (n.partIndex === 0 ? [] : [i])) : []
      for (const noteIndex of othersRef.current) noteElement(noteIndex)?.classList.add(OTHER_PART_CLASS)
      stepRef.current = 0
      modelRef.current = model
      playhead()?.setTime(0)
      playhead()?.measure(osmd, model)
      playhead()?.show()
      // For checking the playhead against the engraving from a browser console or test (dev builds only).
      if (import.meta.env.DEV) window.__harmonicScore = { model, noteElement, playhead: playheadRef.current }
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
      playheadRef.current?.destroy()
      playheadRef.current = null
      osmdRef.current?.clear()
      osmdRef.current = null
    },
    [],
  )

  // The selected bars, shaded and named on the score.
  const first = selection?.first ?? null
  const last = selection?.last ?? null
  useEffect(() => {
    const container = containerRef.current
    if (!container || !renders) return
    const shade = layer(container, 'sheet-selection')
    if (first === null) {
      shade.hidden = true
      return
    }
    cover(shade, measureBarBoxes(osmdRef.current, container, bars), first, last, container.scrollHeight)
    shade.dataset.label = selectionLabel({ first, last })
  }, [first, last, bars, renders])

  const boxesAt = useCallback(() => measureBarBoxes(osmdRef.current, containerRef.current, bars), [bars])
  const barUnder = useCallback(
    (event) => {
      const container = containerRef.current
      const box = container.getBoundingClientRect()
      return barAtX(boxesAt(), event.clientX - box.left - container.clientLeft + container.scrollLeft)
    },
    [boxesAt],
  )
  const pressRef = useRef(null) // { bar, x, y, dragging } between pointerdown and pointerup

  const hover = (number) => {
    const container = containerRef.current
    if (!container) return
    const light = layer(container, 'sheet-hover')
    if (number === null) light.hidden = true
    else cover(light, boxesAt(), number, number, container.scrollHeight)
  }

  // While playing or recording the bars can't be picked, so nothing may look clickable.
  useEffect(() => {
    if (selectable) return
    const light = containerRef.current?.querySelector(':scope > .sheet-hover')
    if (light) light.hidden = true
  }, [selectable])

  const onPointerDown = (event) => {
    if (!selectable || event.button !== 0) return
    const bar = barUnder(event)
    pressRef.current = bar === null ? null : { bar, x: event.clientX, y: event.clientY, dragging: false }
  }
  const onPointerMove = (event) => {
    if (!selectable) return
    if (event.pointerType === 'mouse') hover(barUnder(event))
    const press = pressRef.current
    if (!press || event.pointerType !== 'mouse' || !(event.buttons & 1)) return
    const bar = barUnder(event)
    if (bar === null || (bar === press.bar && !press.dragging)) return
    press.dragging = true
    onBarDrag?.(press.bar, bar)
  }
  const onPointerUp = (event) => {
    const press = pressRef.current
    pressRef.current = null
    if (!selectable || !press || press.dragging) return
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX) return
    onBarTap?.(press.bar, { extend: event.shiftKey })
  }
  const onPointerLeave = () => {
    hover(null)
  }

  return (
    <div
      className={`sheet-music-viewer${selectable ? ' sheet-music-viewer--selectable' : ''}`}
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        pressRef.current = null
      }}
      onPointerLeave={onPointerLeave}
    />
  )
})

export default SheetMusicViewer
