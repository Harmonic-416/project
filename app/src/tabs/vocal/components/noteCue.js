import { useCallback, useState } from 'react'

const STORAGE_KEY = 'harmonic.playheadNoteCue'

/** Whether the note cue (scorePlayhead.js) is on in this browser: on unless turned off. */
export function loadNoteCue() {
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveNoteCue(on) {
  try {
    if (on) globalThis.localStorage.removeItem(STORAGE_KEY)
    else globalThis.localStorage.setItem(STORAGE_KEY, 'off')
  } catch {
    // Private window or blocked storage: the choice lasts until reload.
  }
}

/** [on, setOn] for the note cue, remembered in this browser. */
export function useNoteCue() {
  const [on, setOn] = useState(loadNoteCue)
  const update = useCallback((next) => {
    saveNoteCue(next)
    setOn(next)
  }, [])
  return [on, update]
}
