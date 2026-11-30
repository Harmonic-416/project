import { useEffect, useRef } from 'react'
import { neighbourOnset } from './playheadMap.js'

// Keys typed into these belong to them (a focused button already plays/pauses on Space).
const OWN_KEYS = 'input, textarea, select, button, a[href], [contenteditable=""], [contenteditable="true"], [role="slider"], [role="tab"]'

/** Every distinct time a note of the practised part (the rendered part 0) starts, ascending. */
export function practisedOnsets(notes) {
  const own = notes.filter((n) => n.partIndex === 0)
  const times = [...new Set((own.length ? own : notes).map((n) => n.time))].sort((a, b) => a - b)
  return times
}

/**
 * MuseScore's score keys, on the window while a score is open (`enabled`):
 *   Space        play / pause (ends an audition instead, if one is playing)
 *   ← / →        move the start point to the previous / next note of your part
 *                (when picking a start point is possible: `onStep` given)
 * Ignored while typing in a field, on a focused control, or with Ctrl / Cmd / Alt held.
 * `onStep(time, noteIndex)` gets the new start time and the note there.
 */
export function useScoreKeys({ enabled, scoreModel, playing, start, auditioning, onPlay, onPause, onStopAudition, onStep }) {
  const latest = useRef(null)
  latest.current = { scoreModel, playing, start, auditioning, onPlay, onPause, onStopAudition, onStep }

  useEffect(() => {
    if (!enabled) return undefined
    const onKey = (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (event.target instanceof Element && event.target.closest(OWN_KEYS)) return
      const s = latest.current
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault() // not a page scroll
        if (s.auditioning) s.onStopAudition?.()
        else if (s.playing) s.onPause?.()
        else s.onPlay?.()
        return
      }
      if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && s.onStep && s.scoreModel && !s.playing) {
        event.preventDefault()
        const time = neighbourOnset(practisedOnsets(s.scoreModel.notes), s.start, event.key === 'ArrowRight' ? 1 : -1)
        const notes = s.scoreModel.notes
        let noteIndex = notes.findIndex((n) => n.partIndex === 0 && Math.abs(n.time - time) < 1e-6)
        if (noteIndex < 0) noteIndex = notes.findIndex((n) => Math.abs(n.time - time) < 1e-6)
        s.onStep(time, noteIndex)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
