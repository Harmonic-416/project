import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import './SheetMusicViewer.css'
import { extractScoreModel } from '../notation/scoreModel.js'
import { scaleTempoMarks } from '../notation/tempoMarks.js'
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
 */
// Notes of the parts you aren't singing, when all parts are shown (see SheetMusicViewer.css).
const OTHER_PART_CLASS = 'sheet-note--other-part'

/** Smaller notation on phone-width screens so a few bars fit across. */
function zoomFor(width) {
  if (width < 480) return 0.8
  if (width < 768) return 0.9
  return 1
}

const SheetMusicViewer = forwardRef(function SheetMusicViewer({ content, onReady, onError, tempoFactor = 1, noteCue = true }, ref) {
  const containerRef = useRef(null)
  const osmdRef = useRef(null)
  const playheadRef = useRef(null) // scorePlayhead.js controller
  const modelRef = useRef(null) // the rendered score's model, for the playhead's stops
  const stepRef = useRef(0) // the cursor stop the playhead is at (next / goToStep)
  const sourceNotesRef = useRef([]) // OSMD Notes, aligned with scoreModel.notes
  const marksRef = useRef(new Map()) // note index -> Set of classes we added (re-applied after every render)
  const tempoFactorRef = useRef(tempoFactor) // re-applied to the tempo marks after every render
  const othersRef = useRef([]) // note indexes of the other parts, dimmed so the singer's own line stands out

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

  return <div className="sheet-music-viewer" ref={containerRef} />
})

export default SheetMusicViewer
