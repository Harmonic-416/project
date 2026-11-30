import { samePassage, validSections } from './sectionLibrary.js'

/**
 * Where saved practice sections live (change: add-vocal-segment-library):
 *  - signed out, in this browser's localStorage, under the guest key;
 *  - signed in, on the account (migration 0029, src/lib/practiceSections.ts),
 *    with a copy in localStorage under the user's key, so the library still
 *    opens when the network doesn't (it says so, and saving waits for it).
 * The first time someone signs in on a browser that holds guest sections,
 * those move to the account (a passage already there is not saved twice)
 * and the guest copy is cleared.
 *
 * Storage can be missing, full or blocked (private windows, previews), so
 * every access is guarded and the library then works in memory.
 *
 *   remote: { list(): Promise<section[]>, insert(section): Promise<section>,
 *             update(section): Promise<section>, remove(id): Promise<void> } or null
 */

const PREFIX = 'harmonic.sections.'
// Postgres unique_violation: the passage is already a section on the account (migration 0029's index).
const DUPLICATE = '23505'

export function sectionsKey(userId) {
  return `${PREFIX}${userId ?? 'guest'}`
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function loadLocalSections(key, storage = defaultStorage()) {
  try {
    return validSections(JSON.parse(storage?.getItem(key) ?? '[]'))
  } catch {
    return []
  }
}

export function storeLocalSections(key, sections, storage = defaultStorage()) {
  try {
    storage?.setItem(key, JSON.stringify(sections))
  } catch {
    // Full or blocked: the sections stay in memory for this visit.
  }
  return sections
}

function clearLocal(key, storage) {
  try {
    storage?.removeItem(key)
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

let localIds = 0
/** An id for a section kept only in this browser. */
export function localSectionId() {
  localIds += 1
  return `local-${Date.now().toString(36)}-${localIds}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * The library for one person. `load()` resolves to { sections, offline }:
 * offline is true when the account couldn't be reached and the browser copy
 * was shown instead. Every write resolves to the new list.
 */
export function createSectionStore({ userId = null, remote = null, storage = defaultStorage() } = {}) {
  const key = sectionsKey(userId)
  const guestKey = sectionsKey(null)
  const signedIn = Boolean(userId && remote)
  let sections = loadLocalSections(key, storage)

  const keep = (next) => {
    sections = storeLocalSections(key, next, storage)
    return sections
  }

  async function fetchAll() {
    if (!signedIn) return { sections, offline: false }
    let mine
    try {
      mine = await remote.list()
    } catch (err) {
      console.error('Could not load your saved sections', err)
      return { sections, offline: true }
    }
    // Sections saved before signing in on this browser move to the account.
    const guests = loadLocalSections(guestKey, storage)
    if (guests.length) {
      let raced = false
      for (const guest of guests) {
        if (mine.some((s) => samePassage(s, guest))) continue
        try {
          mine = [...mine, await remote.insert(guest)]
        } catch (err) {
          // Another tab (or an earlier load) moved it first: the account has it, which is the point.
          if (err?.code === DUPLICATE) {
            raced = true
            continue
          }
          console.error('Could not move a saved section to your account', err)
          return { sections: keep(mine), offline: true }
        }
      }
      clearLocal(guestKey, storage)
      if (raced) {
        try {
          mine = await remote.list()
        } catch {
          // The list without the raced rows is still right about everything else.
        }
      }
    }
    return { sections: keep(mine), offline: false }
  }

  // One load at a time: React runs a mounting effect twice in development, and two loads
  // would both try to move the same guest sections.
  let loading = null
  function load() {
    loading ??= fetchAll().finally(() => {
      loading = null
    })
    return loading
  }

  /** Save a section; one for a passage already saved returns the list unchanged. */
  async function add(section) {
    if (sections.some((s) => samePassage(s, section))) return sections
    const saved = signedIn ? await remote.insert(section) : { ...section, id: section.id ?? localSectionId() }
    return keep([...sections, saved])
  }

  async function update(section) {
    const saved = signedIn ? await remote.update(section) : section
    return keep(sections.map((s) => (s.id === saved.id ? saved : s)))
  }

  async function remove(id) {
    if (signedIn) await remote.remove(id)
    return keep(sections.filter((s) => s.id !== id))
  }

  return { key, load, add, update, remove, current: () => sections }
}
