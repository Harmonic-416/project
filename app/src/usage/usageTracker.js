/**
 * Usage analytics timer: how long a signed-in person spends on each screen
 * and in each dialog, per day and per session.
 *
 * Time counts only while all of these hold: tracking is running (signed in,
 * no Do Not Track / Global Privacy Control — useUsage.js decides), a screen
 * has been reported, the tab is visible, and the person is here. "Here" means
 * they touched the page (pointer, key, wheel, touch or scroll) within the
 * last `idleMs`, or within the last `holdMs` while something is playing or
 * listening (`hold()`): singing or playing along is hands-free, so two
 * minutes without a touch is normal there. A tab left open overnight
 * therefore adds at most `idleMs` after its last touch, not the night, and a
 * song left looping adds at most `holdMs`.
 *
 * While a dialog is open (`openModal`) the time is credited to the dialog
 * instead of the screen underneath, so the names always add up to the time
 * spent.
 *
 * A session is one sitting. It gets a random id, and a new one starts when
 * counting resumes after `sessionGapMs` with nothing counted. The id and the
 * time it was last used are handed to `sessionStore`, so a reload or a second
 * tab within that gap carries on the same session.
 *
 * Time is kept per session and screen in memory and sent through
 * `send({ screen, seconds, visit, session }, { keepalive })`, which adds it
 * to today's row and the session's row on the server (record_usage,
 * migration 0031):
 *   - on a tick, at most once per `flushMs`;
 *   - when the screen changes or a dialog opens or closes (what was left
 *     behind; the new one's visit rides along with its first seconds);
 *   - when the tab is hidden, the page is unloaded, or tracking stops
 *     (sign-out), with `keepalive` so the request outlives the page.
 * A failed send puts its seconds back (capped at `maxSeconds` per screen,
 * the server's per-call clamp) and backs off — one minute, then doubling up
 * to 15 — so a missing network or function never turns into a request storm.
 * Offline, nothing is sent. Nothing here throws or shows anything: analytics
 * must never get in the way of practising.
 */

export const USAGE_TIMING = Object.freeze({
  tickMs: 15_000,
  flushMs: 60_000,
  idleMs: 120_000,
  holdMs: 30 * 60_000,
  sessionGapMs: 30 * 60_000,
  maxSeconds: 90,
  maxBackoffMs: 15 * 60_000,
})

// Interaction events arrive in bursts (a pointer move is dozens a second);
// within this window only the timestamp moves.
const INPUT_THROTTLE_MS = 1_000

/** True when the browser asks not to be tracked (Do Not Track or Global Privacy Control). */
export function usageOptedOut(nav = globalThis.navigator, win = globalThis.window) {
  try {
    if (nav?.globalPrivacyControl === true) return true
    const dnt = nav?.doNotTrack ?? win?.doNotTrack ?? nav?.msDoNotTrack
    return dnt === '1' || dnt === 'yes'
  } catch {
    return true
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A random session id; null where the browser cannot make one (the daily row is still written). */
export function newSessionId(cryptoImpl = globalThis.crypto) {
  try {
    return cryptoImpl?.randomUUID?.() ?? null
  } catch {
    return null
  }
}

const NO_STORE = { load: () => null, save: () => {} }

export function createUsageTracker({
  send,
  now = () => Date.now(),
  isVisible = () => true,
  isOnline = () => true,
  timing = USAGE_TIMING,
  schedule = (fn, ms) => setInterval(fn, ms),
  unschedule = (id) => clearInterval(id),
  newId = newSessionId,
  sessionStore = NO_STORE,
}) {
  const { tickMs, flushMs, idleMs, holdMs, sessionGapMs, maxSeconds, maxBackoffMs } = { ...USAGE_TIMING, ...timing }
  const capMs = maxSeconds * 1000

  let running = false
  let generation = 0 // bumped on start and stop, so a late failure never refills another sign-in's time
  let user = null
  let screen = null
  let modals = [] // open dialogs, the last one on top
  let holds = 0 // things playing or listening right now
  let visible = true
  let lastInput = 0
  let since = null // start of the active stretch not yet credited, or null
  let lastFlush = 0
  let failures = 0
  let retryAt = 0
  let timer = null
  let lastVisit = { user: null, screen: null }
  let session = { id: null, last: 0 } // this sitting, and when time was last counted in it
  let sessionUser = null
  let sessionSaved = 0
  const pending = new Map() // session + screen -> { session, screen, ms, visit }

  // What the time goes to: the dialog on top, or the screen.
  const target = () => (modals.length ? modals[modals.length - 1] : screen)
  const allowance = () => (holds > 0 ? holdMs : idleMs)
  const active = (t) => running && target() !== null && visible && t - lastInput < allowance()

  const entryFor = (name, sessionId = session.id) => {
    const key = `${sessionId ?? ''}\n${name}`
    let entry = pending.get(key)
    if (!entry) {
      entry = { session: sessionId, screen: name, ms: 0, visit: false }
      pending.set(key, entry)
    }
    return entry
  }

  const saveSession = (t, force = false) => {
    // (A clock set back must not silence the store, hence the first test.)
    if (!force && t >= sessionSaved && t - sessionSaved < flushMs) return
    sessionSaved = t
    try {
      sessionStore.save({ user, id: session.id, last: session.last })
    } catch {
      // Storage is full or blocked: the session then lasts as long as this page.
    }
  }

  // The sitting a reload or another tab is in, if it is this user's and still recent at `t`.
  const sharedSession = (t) => {
    let saved = null
    try {
      saved = sessionStore.load()
    } catch {
      return null
    }
    if (!saved || saved.user !== user || !UUID.test(String(saved.id))) return null
    if (!Number.isFinite(saved.last) || saved.last > t || t - saved.last >= sessionGapMs) return null
    return { id: saved.id, last: saved.last }
  }

  // Counting is (re)starting at `t`: carry on this sitting, or begin a new one after a long gap.
  const touchSession = (t) => {
    // Math.abs: a clock set back by more than the gap also ends the sitting.
    const stale = session.id === null || Math.abs(t - session.last) >= sessionGapMs
    if (stale) {
      const before = session.id
      session = sharedSession(t) ?? { id: newId(), last: t }
      // Coming back after the gap opens the screen again, as far as the new session is concerned.
      if (before !== null && session.id !== before && target() !== null) entryFor(target()).visit = true
    }
    session.last = Math.max(session.last, t)
    saveSession(t, stale)
  }

  // Credit the active stretch up to `t` (or up to when it went idle) to the dialog or screen on show.
  const accrue = (t) => {
    if (since !== null) {
      const end = Math.min(t, lastInput + allowance())
      if (end > since) {
        const entry = entryFor(target())
        entry.ms = Math.min(entry.ms + (end - since), capMs)
        session.last = Math.max(session.last, end)
        saveSession(end)
      }
    }
    since = null
  }

  // Start a stretch at `t` if the person is here.
  const resume = (t) => {
    if (since !== null) return
    if (!active(t)) return
    touchSession(t)
    since = t
  }

  const markVisit = (name) => {
    if (!running || name === null) return
    if (lastVisit.user === user && lastVisit.screen === name) return
    lastVisit = { user, screen: name }
    entryFor(name).visit = true
  }

  const failed = (entry, ms, visit, sentIn) => {
    if (sentIn !== generation) return
    const back = entryFor(entry.screen, entry.session)
    back.ms = Math.min(back.ms + ms, capMs)
    back.visit = back.visit || visit
    failures += 1
    retryAt = now() + Math.min(flushMs * 2 ** (failures - 1), maxBackoffMs)
  }

  const succeeded = (sentIn) => {
    if (sentIn !== generation) return
    failures = 0
    retryAt = 0
  }

  const flush = ({ force = false, keepalive = false, except = null } = {}) => {
    const t = now()
    accrue(t)
    resume(t)
    if (!running) return
    if (!force && t - lastFlush < flushMs) return
    if (t < retryAt || !isOnline()) return
    lastFlush = t
    for (const [key, entry] of pending) {
      if (entry.screen === except && entry.session === session.id) continue
      const seconds = Math.floor(entry.ms / 1000)
      if (seconds === 0 && !entry.visit) continue
      const { visit } = entry
      entry.ms -= seconds * 1000
      entry.visit = false
      if (entry.ms === 0) pending.delete(key)
      const sentIn = generation
      // Called synchronously, so a keepalive request starts before the page goes.
      let result
      try {
        result = Promise.resolve(send({ screen: entry.screen, seconds, visit, session: entry.session }, { keepalive }))
      } catch (error) {
        result = Promise.reject(error)
      }
      result.then(
        () => succeeded(sentIn),
        () => failed(entry, seconds * 1000, visit, sentIn),
      )
    }
  }

  return {
    /** Begin counting for a signed-in user (their id keeps a re-start on the same screen from adding a visit). */
    start(userId = null) {
      if (running) return
      const t = now()
      running = true
      generation += 1
      user = userId
      visible = Boolean(isVisible())
      lastInput = t
      lastFlush = t
      since = null
      // A sitting belongs to one account; a reload or another tab's is picked up in touchSession.
      if (sessionUser !== userId) session = { id: null, last: 0 }
      sessionUser = userId
      touchSession(t)
      markVisit(screen)
      resume(t)
      timer = schedule(() => flush(), tickMs)
    },

    /** Stop counting: send what is pending (keepalive, the session may be ending) and forget the rest. */
    stop() {
      if (!running) return
      flush({ force: true, keepalive: true })
      running = false
      since = null
      pending.clear()
      generation += 1
      failures = 0
      retryAt = 0
      if (timer !== null) unschedule(timer)
      timer = null
    },

    /** The screen now on show (a name from USAGE_SCREENS). Opening a different one is a visit. */
    setScreen(name) {
      if (name === screen) return
      const t = now()
      accrue(t)
      screen = name
      markVisit(name)
      resume(t)
      flush({ force: true, except: target() })
    },

    /** A dialog opened (a name from USAGE_MODALS): until it closes, the time is the dialog's. Each opening is a visit. */
    openModal(name) {
      if (!name || modals.includes(name)) return
      const t = now()
      accrue(t)
      modals = [...modals, name]
      if (running) entryFor(name).visit = true
      resume(t)
      flush({ force: true, except: name })
    },

    closeModal(name) {
      if (!modals.includes(name)) return
      const t = now()
      accrue(t)
      modals = modals.filter((open) => open !== name)
      resume(t)
      flush({ force: true })
    },

    /**
     * Something is playing or listening (a song, a drill, the tuner): the
     * person is here without touching the page. Returns the release function;
     * call it when the playing stops.
     */
    hold() {
      const t = now()
      accrue(t)
      holds += 1
      resume(t)
      let released = false
      return () => {
        if (released) return
        released = true
        const at = now()
        accrue(at)
        holds = Math.max(0, holds - 1)
        // Stopping is itself a sign of life, when the stretch was still being counted.
        if (holds === 0 && at - lastInput < holdMs) lastInput = at
        resume(at)
      }
    },

    setVisible(next) {
      const t = now()
      accrue(t)
      visible = Boolean(next)
      if (visible) {
        lastInput = t
        resume(t)
      } else {
        flush({ force: true, keepalive: true })
      }
    },

    /** A touch, click, key, wheel or scroll: the person is here. */
    interaction() {
      const t = now()
      if (t - lastInput < INPUT_THROTTLE_MS) {
        lastInput = t
        return
      }
      accrue(t)
      lastInput = t
      resume(t)
    },

    pageHide() {
      flush({ force: true, keepalive: true })
    },

    /** Run the periodic check now (the interval calls this). */
    tick() {
      flush()
    },

    /** For tests: what is waiting to be sent, in whole seconds, by screen. */
    pendingSeconds() {
      const t = now()
      accrue(t)
      resume(t)
      const totals = {}
      for (const entry of pending.values()) totals[entry.screen] = (totals[entry.screen] ?? 0) + entry.ms
      return Object.fromEntries(Object.entries(totals).map(([name, ms]) => [name, Math.floor(ms / 1000)]))
    },

    /** For tests: the current session id. */
    get sessionId() {
      return session.id
    },

    get running() {
      return running
    },
  }
}

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']

/** Wire a tracker to the page's visibility, unload and input events. Returns the detach function. */
export function attachUsageListeners(tracker, { win = globalThis.window, doc = globalThis.document } = {}) {
  const onVisibility = () => tracker.setVisible(doc.visibilityState !== 'hidden')
  const onPageHide = () => tracker.pageHide()
  const onInput = () => tracker.interaction()
  const options = { passive: true, capture: true }
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('pagehide', onPageHide)
  for (const type of INPUT_EVENTS) win.addEventListener(type, onInput, options)
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('pagehide', onPageHide)
    for (const type of INPUT_EVENTS) win.removeEventListener(type, onInput, options)
  }
}
