import { useCallback, useEffect, useState } from 'react'
import '../App.css'
import OnboardingProvider from '../ui/onboarding/OnboardingProvider.jsx'
import { shouldShowWelcome } from '../ui/onboarding/onboardingStore.js'
import SocialTab from '../tabs/social/SocialTab.jsx'
import { readRehearsalLink } from '../tabs/shared/songRehearsal.js'
import { useSession } from '../auth/useSession.js'
import { friendlyAuthError, readOAuthError } from '../auth/authHelpers.js'
import { useLearnProgressSync } from '../tabs/guitar/learn/useLearnProgressSync.js'
import { useMyFilesSync } from '../tabs/home/useMyFilesSync.js'
import { useUsageTracking } from '../usage/useUsage.js'
import { readSharedAttemptId, readSharedAttemptInstrument, shareUrlFor } from '../tabs/vocal/share/sharedAttempt.js'
import { readInviteCode } from '@backend/friends'
import AccountPage from './AccountPage.jsx'
import { APP_PATHS, LAST_APP_KEY, appForInstrument } from './appRoute.js'

// A share link (/vocal?attempt=<id>, /guitar?attempt=<id>&instrument=guitar)
// is kept in sessionStorage until the attempt has been opened, so it survives
// the Google / GitHub sign-in round trip, which comes back to the bare site
// address and from there to this app (appRoute.js).
const PENDING_ATTEMPT_KEY = 'harmonic.pendingSharedAttempt'
const PENDING_INSTRUMENT_KEY = 'harmonic.pendingSharedAttemptInstrument'

/** The id of a share link being opened in this app, or null. */
function takeSharedAttempt(app) {
  const fromLink = readSharedAttemptId(window.location.href)
  const instrument = readSharedAttemptInstrument(window.location.href)
  try {
    if (fromLink) {
      sessionStorage.setItem(PENDING_ATTEMPT_KEY, fromLink)
      sessionStorage.setItem(PENDING_INSTRUMENT_KEY, instrument)
      window.history.replaceState(null, '', window.location.pathname)
      return appForInstrument(instrument) === app ? fromLink : null
    }
    const pending = sessionStorage.getItem(PENDING_ATTEMPT_KEY)
    return pending && appForInstrument(sessionStorage.getItem(PENDING_INSTRUMENT_KEY)) === app ? pending : null
  } catch {
    return fromLink && appForInstrument(instrument) === app ? fromLink : null
  }
}

// An invite link (/?invite=<code>, forwarded here) is kept the same way until
// Friends has made the (signed-in) visitor friends with whoever sent it.
const PENDING_INVITE_KEY = 'harmonic.pendingInvite'

/** The invite code being opened, or null. */
function takeInvite() {
  const fromLink = readInviteCode(window.location.href)
  try {
    if (fromLink) {
      sessionStorage.setItem(PENDING_INVITE_KEY, fromLink)
      window.history.replaceState(null, '', window.location.pathname)
      return fromLink
    }
    return sessionStorage.getItem(PENDING_INVITE_KEY)
  } catch {
    return fromLink
  }
}

/** A sign-in that bounced back says why in the address bar; read it once. */
function takeOAuthNotice() {
  const raw = readOAuthError(window.location.href)
  if (!raw) return null
  window.history.replaceState(null, '', window.location.pathname)
  return friendlyAuthError(raw)
}

function rememberApp(app) {
  try {
    sessionStorage.setItem(LAST_APP_KEY, app)
  } catch {
    // storage blocked: a sign-in round trip lands on the default app
  }
}

/**
 * One of Harmonic's two apps: Vocal (/vocal) or Guitar (/guitar), each its own
 * page (entries/). `app` is 'vocal' or 'guitar' and `Main` its instrument tab,
 * passed in by the entry so each page bundles only its own instrument.
 *
 * Screens: the instrument tab, the Account page (the account chip, and
 * anything that used to send you to Home), and Friends (from the Account page,
 * or an invite link). The instrument tabs ask to go somewhere with
 * `onNavigate(name)`: 'home' is the Account page, 'social' is Friends, this
 * app's own name is its tab, and the other instrument's name opens the other
 * app.
 */
function AppShell({ instrument: app, Main }) {
  const [openedAt] = useState(Date.now)
  const [firstOpen] = useState(() => shouldShowWelcome(window.location.href))
  const [destination, setDestination] = useState({ tab: null, sequence: 0 })
  const [sharedAttemptId, setSharedAttemptId] = useState(() => takeSharedAttempt(app))
  const [invite, setInvite] = useState(takeInvite)
  const [notice] = useState(takeOAuthNotice)
  const [rehearsalLink] = useState(readRehearsalLink)
  const [screen, setScreen] = useState(invite ? 'friends' : notice ? 'account' : 'main')
  // One session for the whole app: the Account page owns the sign-in UI, the
  // instrument tab only reads `auth.user` to decide what it may save.
  const auth = useSession()
  const accountCreated = Date.parse(auth.user?.created_at)
  const lastSignIn = Date.parse(auth.user?.last_sign_in_at)
  const returningAccount = lastSignIn - accountCreated > 60_000 || openedAt - accountCreated > 86_400_000
  // Guitar → Learn's progress follows the account (signing in merges it, signing out clears it here).
  const learnProgressVersion = useLearnProgressSync(auth.user?.id ?? null)
  // Song files opened from a file are kept on the device and, signed in, on the account (useMyFilesSync.js).
  const myFilesVersion = useMyFilesSync(auth.user?.id ?? null)
  // Time per screen per day while signed in (usage/; the screens report themselves).
  useUsageTracking(auth)
  useEffect(() => rememberApp(app), [app])

  const sharedAttemptDone = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_ATTEMPT_KEY)
      sessionStorage.removeItem(PENDING_INSTRUMENT_KEY)
    } catch {
      // storage blocked: nothing was kept
    }
    setSharedAttemptId(null)
  }, [])

  const inviteDone = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_INVITE_KEY)
    } catch {
      // storage blocked: nothing was kept
    }
    setInvite(null)
  }, [])

  // Account page: open an attempt a friend sent (or one of yours). This
  // instrument's opens here; the other's opens in the other app.
  const openAttempt = useCallback(({ id, instrument }) => {
    if (appForInstrument(instrument) !== app) {
      window.location.assign(shareUrlFor(id, window.location.origin, instrument))
      return
    }
    setSharedAttemptId(id)
    setScreen('main')
  }, [app])

  const navigate = useCallback((name) => {
    if (name === app) setScreen('main')
    else if (name === 'social') setScreen('friends')
    else if (name in APP_PATHS) window.location.assign(APP_PATHS[name])
    else setScreen('account')
  }, [app])

  // Welcome: this app's own choice starts it where a newcomer should begin
  // (Guitar's tuner, Vocal's warm-up); "Just look around" stays put.
  const openWelcomeDestination = (tab) => {
    if (tab !== app) return
    setDestination((current) => ({ tab, sequence: current.sequence + 1 }))
    setScreen('main')
  }

  return (
    <OnboardingProvider instrument={app} initialWelcome={firstOpen && !sharedAttemptId && !invite && !rehearsalLink}
      ready={auth.ready !== false} returningAccount={returningAccount} onDestination={openWelcomeDestination}>
      <div className="app" data-section={app}>
        <main className="content">
          {screen === 'account' ? (
            <AccountPage
              app={app}
              auth={auth}
              notice={notice ?? (auth.signInError ? friendlyAuthError(auth.signInError) : null)}
              onBack={() => setScreen('main')}
              onOpenFriends={() => setScreen('friends')}
              onOpenAttempt={openAttempt}
            />
          ) : screen === 'friends' ? (
            <SocialTab auth={auth} onNavigate={navigate} onBack={() => setScreen('account')} inviteCode={invite} onInviteDone={inviteDone} />
          ) : (
            <Main
              auth={auth}
              key={destination.sequence}
              initialView={destination.tab === 'guitar' ? 'tuner' : undefined}
              initialSection={destination.tab === 'vocal' ? 'learn' : undefined}
              initialWarmUp={destination.tab === 'vocal'}
              onNavigate={navigate}
              sharedAttemptId={sharedAttemptId}
              onSharedAttemptDone={sharedAttemptDone}
              learnProgressVersion={learnProgressVersion}
              myFilesVersion={myFilesVersion}
            />
          )}
        </main>
        <div id="onboarding-tip-dock" />
      </div>
    </OnboardingProvider>
  )
}

export default AppShell
