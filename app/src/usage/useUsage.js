import { useEffect } from 'react'
import { recordUsage, recordUsageKeepalive } from '@backend/usage'
import { supabase, supabaseConfig } from '../lib/supabaseClient.js'
import { attachUsageListeners, createUsageTracker, usageOptedOut } from './usageTracker.js'

/**
 * The app's one usage tracker (usageTracker.js). Tabs say which screen is on
 * show with useUsageScreen; App turns counting on with useUsageTracking while
 * someone is signed in. Signed out, or with Do Not Track / Global Privacy
 * Control on, nothing is counted, no listener is attached and nothing is sent.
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

const tracker = createUsageTracker({
  send,
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
})

/** Report the screen this component shows (a USAGE_SCREENS name); null or undefined reports nothing. */
export function useUsageScreen(screen) {
  useEffect(() => {
    if (screen) tracker.setScreen(screen)
  }, [screen])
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
