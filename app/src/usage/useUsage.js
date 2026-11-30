import { useEffect, useRef } from 'react'
import { recordUsage, recordUsageKeepalive } from '@backend/usage'
import { supabase, supabaseConfig } from '../lib/supabaseClient.js'
import { attachUsageListeners, createUsageTracker, usageOptedOut } from './usageTracker.js'

/**
 * The app's one usage tracker (usageTracker.js). Tabs say which screen is on
 * show with useUsageScreen, dialogs say when they are open with useUsageModal
 * or useUsageDialog, and anything that plays or listens says so with
 * useUsageHold. App turns counting on with useUsageTracking while someone is
 * signed in. Signed out, or with Do Not Track / Global Privacy Control on,
 * nothing is counted, no listener is attached and nothing is sent.
 */

// The signed-in user's access token, for the keepalive request on page hide
// and sign-out, which cannot wait for supabase-js to look the session up.
const token = { current: null }

function send(entry, { keepalive }) {
  if (keepalive && supabaseConfig && token.current) {
    return recordUsageKeepalive({ ...supabaseConfig, accessToken: token.current }, entry)
  }
  return recordUsage(supabase, entry)
}

// The current session (one sitting): its random id and when time was last
// counted in it, so a reload or a second tab within half an hour carries on
// the same one. Only written while tracking is on.
const SESSION_KEY = 'harmonic:usage-session'
const sessionStore = {
  load() {
    const raw = globalThis.localStorage?.getItem(SESSION_KEY)
    return raw ? JSON.parse(raw) : null
  },
  save(value) {
    globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify(value))
  },
}

const tracker = createUsageTracker({
  send,
  sessionStore,
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
})

/** Report the screen this component shows (a USAGE_SCREENS name); null or undefined reports nothing. */
export function useUsageScreen(screen) {
  useEffect(() => {
    if (screen) tracker.setScreen(screen)
  }, [screen])
}

/** Report a dialog (a USAGE_MODALS name) as open while `open` is true; its time is then its own, not the screen's. */
export function useUsageModal(name, open = true) {
  useEffect(() => {
    if (!name || !open) return undefined
    tracker.openModal(name)
    return () => tracker.closeModal(name)
  }, [name, open])
}

/**
 * The same for a native <dialog> opened with showModal(): pass its ref. The
 * element has no "opened" event, so this watches its `open` attribute.
 */
export function useUsageDialog(ref, name) {
  const watched = useRef(null) // { node, stop }
  // Every render, because the dialog may be rendered only some of the time
  // and a ref changing does not re-run an effect. It does nothing unless the
  // element itself changed.
  useEffect(() => {
    const node = ref.current ?? null
    if (watched.current?.node === node) return
    watched.current?.stop()
    watched.current = node ? { node, stop: watchDialog(node, name) } : null
  })
  useEffect(() => () => {
    watched.current?.stop()
    watched.current = null
  }, [])
}

function watchDialog(node, name) {
  const sync = () => (node.open ? tracker.openModal(name) : tracker.closeModal(name))
  sync()
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(sync)
  observer?.observe(node, { attributes: true, attributeFilter: ['open'] })
  return () => {
    observer?.disconnect()
    tracker.closeModal(name)
  }
}

/**
 * Something is playing or listening while `busy` is true (a song, a drill,
 * the tuner): the person is here even with their hands on the instrument, so
 * the two-minute "no touch" rule is stretched to half an hour.
 */
export function useUsageHold(busy) {
  useEffect(() => {
    if (!busy) return undefined
    return tracker.hold()
  }, [busy])
}

/** Count usage while `auth` (useSession) has a signed-in user. */
export function useUsageTracking(auth) {
  const userId = auth?.user?.id ?? null
  const accessToken = auth?.session?.access_token ?? null

  useEffect(() => {
    if (!userId || !supabase || usageOptedOut()) return undefined
    const detach = attachUsageListeners(tracker)
    tracker.start(userId)
    return () => {
      // Still the signed-out user's token here: the last flush goes out as them.
      detach()
      tracker.stop()
      token.current = null
    }
  }, [userId])

  // Declared after the effect above, so on sign-out its clean-up (the last
  // flush) still sees the old token, and on sign-in or refresh this sets it.
  useEffect(() => {
    if (userId && accessToken) token.current = accessToken
  }, [userId, accessToken])
}
