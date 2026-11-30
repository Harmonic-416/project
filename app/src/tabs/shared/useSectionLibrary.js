import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  deletePracticeSection,
  listPracticeSections,
  savePracticeSection,
  updatePracticeSection,
} from '@backend/practiceSections'
import { findSection, makeSection, recordPractice, setMastered } from './sectionLibrary.js'
import { createSectionStore, localSectionId } from './sectionStore.js'

/**
 * The practice library for whoever is using the app (sectionStore.js keeps it
 * in this browser signed out, on the account signed in). One instance lives
 * in the instrument tab, so the library view, the song screen and the take
 * summary all read and write the same list.
 *
 * Returns { sections, ready, offline, error, save, practised, master, remove }:
 *   save(fields)               a new section (makeSection's fields); resolves to it
 *   practised(passage, score)  a take of exactly a saved section's bars: its score joins the section
 *   master(id, on)             mark / unmark mastered
 *   remove(id)
 */
export function useSectionLibrary({ supabase = null, userId = null, instrument = 'voice' } = {}) {
  const store = useMemo(() => {
    const remote =
      userId && supabase
        ? {
            list: () => listPracticeSections(supabase, instrument),
            insert: (section) => savePracticeSection(supabase, section),
            update: (section) => updatePracticeSection(supabase, section),
            remove: (id) => deletePracticeSection(supabase, id),
          }
        : null
    return createSectionStore({ userId, remote })
  }, [supabase, userId, instrument])

  const [state, setState] = useState(() => ({ store, sections: store.current(), ready: false, offline: false }))
  const [error, setError] = useState(null)
  let current = state
  if (state.store !== store) {
    current = { store, sections: store.current(), ready: false, offline: false }
    setState(current)
  }

  useEffect(() => {
    let live = true
    store.load().then(({ sections, offline }) => {
      if (live) setState((s) => (s.store === store ? { store, sections, ready: true, offline } : s))
    })
    return () => {
      live = false
    }
  }, [store])

  // Writes go one at a time, so two quick taps can't race each other's read of the list.
  const queue = useRef(Promise.resolve())
  const run = useCallback(
    (write) => {
      const next = queue.current.then(async () => {
        try {
          const sections = await write()
          setState((s) => (s.store === store ? { ...s, sections } : s))
          setError(null)
          return sections
        } catch (err) {
          console.error(err)
          setError(err?.message || 'Could not save to your library.')
          return null
        }
      })
      queue.current = next
      return next
    },
    [store],
  )

  const save = useCallback(
    async (fields) => {
      const section = makeSection({ ...fields, instrument, id: localSectionId() })
      const sections = await run(() => store.add(section))
      return sections ? findSection(sections, section) : null
    },
    [run, store, instrument],
  )

  const practised = useCallback(
    (passage, score) =>
      run(async () => {
        const section = findSection(store.current(), { instrument, ...passage })
        if (!section) return store.current()
        return store.update(recordPractice(section, score))
      }),
    [run, store, instrument],
  )

  const master = useCallback(
    (id, on) =>
      run(async () => {
        const section = store.current().find((s) => s.id === id)
        return section ? store.update(setMastered(section, on)) : store.current()
      }),
    [run, store],
  )

  const remove = useCallback((id) => run(() => store.remove(id)), [run, store])

  return { sections: current.sections, ready: current.ready, offline: current.offline, error, save, practised, master, remove }
}
