/**
 * Usage analytics timer: how long a signed-in person spends on each screen.
 *
 * Time counts only while all of these hold: tracking is running (signed in,
 * no Do Not Track / Global Privacy Control — useUsage.js decides), a screen
 * has been reported, the tab is visible, and the person touched the page
 * (pointer, key, wheel, touch or scroll) within the last `idleMs`. A tab left
 * open overnight therefore adds at most `idleMs` after its last touch, not
 * the night.
 *
 * Time is kept per screen in memory and sent through `send({ screen,
 * seconds, visit }, { keepalive })`, which adds it to today's row on the
 * server (record_usage, migration 0030):
 *   - on a tick, at most once per `flushMs`;
 *   - when the screen changes (the screens left behind; the new one's visit
 *     rides along with its first seconds);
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

export function createUsageTracker({
  send,
  now = () => Date.now(),
  isVisible = () => true,
  isOnline = () => true,
  timing = USAGE_TIMING,
  schedule = (fn, ms) => setInterval(fn, ms),
  unschedule = (id) => clearInterval(id),
}) {
  const { tickMs, flushMs, idleMs, maxSeconds, maxBackoffMs } = timing
  const capMs = maxSeconds * 1000

  let running = false
  let generation = 0 // bumped on start and stop, so a late failure never refills another sign-in's time
  let user = null
  let screen = null
  let visible = true
  let lastInput = 0
  let since = null // start of the active stretch not yet credited, or null
  let lastFlush = 0
  let failures = 0
  let retryAt = 0
  let timer = null
  let lastVisit = { user: null, screen: null }
  const pending = new Map() // screen -> { ms, visit }

  const active = (t) => running && screen !== null && visible && t - lastInput < idleMs

  const entryFor = (name) => {
    let entry = pending.get(name)
    if (!entry) {
      entry = { ms: 0, visit: false }
      pending.set(name, entry)
    }
    return entry
  }

  // Credit the active stretch up to `t` (or up to when it went idle) to the current screen.
  const accrue = (t) => {
    if (since !== null) {
      const end = Math.min(t, lastInput + idleMs)
      if (end > since) {
        const entry = entryFor(screen)
        entry.ms = Math.min(entry.ms + (end - since), capMs)
      }
    }
    since = active(t) ? t : null
  }

  const markVisit = (name) => {
    if (!running || name === null) return
    if (lastVisit.user === user && lastVisit.screen === name) return
    lastVisit = { user, screen: name }
    entryFor(name).visit = true
  }

  const failed = (name, ms, visit, sentIn) => {
    if (sentIn !== generation) return
    const entry = entryFor(name)
    entry.ms = Math.min(entry.ms + ms, capMs)
    entry.visit = entry.visit || visit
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
    if (!running) return
    if (!force && t - lastFlush < flushMs) return
    if (t < retryAt || !isOnline()) return
    lastFlush = t
    for (const [name, entry] of pending) {
      if (name === except) continue
      const seconds = Math.floor(entry.ms / 1000)
      if (seconds === 0 && !entry.visit) continue
      const { visit } = entry
      entry.ms -= seconds * 1000
      entry.visit = false
      if (entry.ms === 0) pending.delete(name)
      const sentIn = generation
      // Called synchronously, so a keepalive request starts before the page goes.
      let result
      try {
        result = Promise.resolve(send({ screen: name, seconds, visit }, { keepalive }))
      } catch (error) {
        result = Promise.reject(error)
      }
      result.then(
        () => succeeded(sentIn),
        () => failed(name, seconds * 1000, visit, sentIn),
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
      markVisit(screen)
      since = active(t) ? t : null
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
      since = active(t) ? t : null
      flush({ force: true, except: name })
    },

    setVisible(next) {
      const t = now()
      accrue(t)
      visible = Boolean(next)
      if (visible) {
        lastInput = t
        since = active(t) ? t : null
      } else {
        since = null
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
      if (since === null && active(t)) since = t
    },

    pageHide() {
      flush({ force: true, keepalive: true })
    },

    /** Run the periodic check now (the interval calls this). */
    tick() {
      flush()
    },

    /** For tests: what is waiting to be sent, in whole seconds. */
    pendingSeconds() {
      const t = now()
      accrue(t)
      return Object.fromEntries([...pending].map(([name, entry]) => [name, Math.floor(entry.ms / 1000)]))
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
