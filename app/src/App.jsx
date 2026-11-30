import { useCallback, useState } from 'react'
import './App.css'
import OnboardingProvider from './ui/onboarding/OnboardingProvider.jsx'
import { shouldShowWelcome } from './ui/onboarding/onboardingStore.js'
import HomeTab from './tabs/home/HomeTab.jsx'
import GuitarTab from './tabs/guitar/GuitarTab.jsx'
import { readRehearsalLink } from './tabs/shared/songRehearsal.js'
import VocalTab from './tabs/vocal/VocalTab.jsx'
import SocialTab from './tabs/social/SocialTab.jsx'
import { useSession } from './auth/useSession.js'
import { useLearnProgressSync } from './tabs/guitar/learn/useLearnProgressSync.js'
import { useMyFilesSync } from './tabs/home/useMyFilesSync.js'
import { useUsageTracking } from './usage/useUsage.js'
import { GuitarIcon, HomeIcon, MicIcon, SocialIcon } from './nav/TabIcons.jsx'
import { readSharedAttemptId, readSharedAttemptInstrument } from './tabs/vocal/share/sharedAttempt.js'
import { readInviteCode } from '@backend/friends'

const TABS = [
  { id: 'home', label: 'Home', Icon: HomeIcon, Component: HomeTab },
  { id: 'guitar', label: 'Guitar', Icon: GuitarIcon, Component: GuitarTab },
  { id: 'vocal', label: 'Vocal', Icon: MicIcon, Component: VocalTab },
  { id: 'social', label: 'Social', Icon: SocialIcon, Component: SocialTab },
]

// A share link (/?attempt=<id>, plus &instrument=guitar for a guitar attempt)
// is kept in sessionStorage until the attempt has been opened, so it survives
// the Google / GitHub sign-in round trip, which comes back to the bare site
// address.
const PENDING_ATTEMPT_KEY = 'harmonic.pendingSharedAttempt'
const PENDING_INSTRUMENT_KEY = 'harmonic.pendingSharedAttemptInstrument'

/** { id, tab } for a share link being opened, or null. */
function takeSharedAttempt() {
  const fromLink = readSharedAttemptId(window.location.href)
  const tabFor = (instrument) => (instrument === 'guitar' ? 'guitar' : 'vocal')
  const instrument = readSharedAttemptInstrument(window.location.href)
  try {
    if (fromLink) {
      sessionStorage.setItem(PENDING_ATTEMPT_KEY, fromLink)
      sessionStorage.setItem(PENDING_INSTRUMENT_KEY, instrument)
      window.history.replaceState(null, '', window.location.pathname)
      return { id: fromLink, tab: tabFor(instrument) }
    }
    const pending = sessionStorage.getItem(PENDING_ATTEMPT_KEY)
    return pending ? { id: pending, tab: tabFor(sessionStorage.getItem(PENDING_INSTRUMENT_KEY)) } : null
  } catch {
    return fromLink ? { id: fromLink, tab: tabFor(instrument) } : null
  }
}

// An invite link (/?invite=<code>) is kept the same way until Social has
// made the (signed-in) visitor friends with whoever sent it.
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

const tabForInstrument = (instrument) => (instrument === 'guitar' ? 'guitar' : 'vocal')

function App() {
  const [openedAt] = useState(Date.now)
  const [firstOpen] = useState(() => shouldShowWelcome(window.location.href))
  const [destination, setDestination] = useState({ tab: null, sequence: 0 })
  const [sharedAttempt, setSharedAttempt] = useState(takeSharedAttempt)
  const [invite, setInvite] = useState(takeInvite)
  // A file from Home's "My files" to open in its tab: { id, tab }.
  const [fileToOpen, setFileToOpen] = useState(null)
  const [scoreToImport, setScoreToImport] = useState(null)
  // A song whose practice sessions Home wants shown (Vocal tab): { songId, songFingerprint, songTitle }.
  const [sessionsToOpen, setSessionsToOpen] = useState(null)
  const [rehearsalLink] = useState(readRehearsalLink)
  const [activeTab, setActiveTab] = useState(invite ? 'social' : (sharedAttempt?.tab ?? rehearsalLink?.tab ?? 'home'))
  // One session for the whole app: Home owns the sign-in UI, the instrument
  // tabs only read `auth.user` to decide what they may save.
  const auth = useSession()
  const accountCreated = Date.parse(auth.user?.created_at)
  const lastSignIn = Date.parse(auth.user?.last_sign_in_at)
  const returningAccount = lastSignIn - accountCreated > 60_000 || openedAt - accountCreated > 86_400_000
  // Guitar → Learn's progress follows the account (signing in merges it, signing out clears it here).
  const learnProgressVersion = useLearnProgressSync(auth.user?.id ?? null)
  // Song files opened from a file are kept on the device and, signed in, on the account (useMyFilesSync.js).
  const myFilesVersion = useMyFilesSync(auth.user?.id ?? null)
  // Time per screen per day while signed in (usage/; the tabs report their screen).
  useUsageTracking(auth)
  const ActiveComponent = TABS.find((tab) => tab.id === activeTab).Component

  const sharedAttemptDone = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_ATTEMPT_KEY)
      sessionStorage.removeItem(PENDING_INSTRUMENT_KEY)
    } catch {
      // storage blocked: nothing was kept
    }
    setSharedAttempt(null)
  }, [])

  const inviteDone = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_INVITE_KEY)
    } catch {
      // storage blocked: nothing was kept
    }
    setInvite(null)
  }, [])

  // Home: open an attempt a friend sent (or one of yours) in its instrument's tab.
  const openAttempt = useCallback(({ id, instrument }) => {
    const tab = tabForInstrument(instrument)
    setSharedAttempt({ id, tab })
    setActiveTab(tab)
  }, [])

  // Home: open a song file kept on this device.
  const openFile = useCallback(({ id, instrument }) => {
    const tab = tabForInstrument(instrument)
    setFileToOpen({ id, tab })
    setActiveTab(tab)
  }, [])
  const fileOpened = useCallback(() => setFileToOpen(null), [])
  const importGuitarScore = useCallback((file) => {
    setScoreToImport(file)
    setDestination((current) => ({ ...current, tab: null }))
    setActiveTab('guitar')
  }, [])
  const scoreImportStarted = useCallback(() => setScoreToImport(null), [])

  // Home: a song's practice sessions, in the tab it was practised in.
  const openSessions = useCallback(({ songId, songFingerprint, songTitle, instrument }) => {
    const tab = tabForInstrument(instrument ?? 'voice')
    setSessionsToOpen({ songId, songFingerprint, songTitle, tab })
    setActiveTab(tab)
  }, [])
  const sessionsOpened = useCallback(() => setSessionsToOpen(null), [])

  const navigate = useCallback((tab) => {
    if (tab !== activeTab) setDestination((current) => ({ ...current, tab: null }))
    if (tab !== 'guitar') setScoreToImport(null)
    setActiveTab(tab)
  }, [activeTab])
  const openWelcomeDestination = (tab) => {
    setDestination((current) => ({ tab, sequence: current.sequence + 1 }))
    setActiveTab(tab)
  }

  return (
    <OnboardingProvider initialWelcome={firstOpen && !sharedAttempt && !invite && !rehearsalLink}
      ready={auth.ready !== false} returningAccount={returningAccount} onDestination={openWelcomeDestination}>
      <div className="app" data-section={activeTab}>
        <main className="content">
          <ActiveComponent
            auth={auth}
            key={destination.sequence}
            initialView={destination.tab === 'guitar' && activeTab === 'guitar' ? 'tuner' : undefined}
            initialSection={destination.tab === 'vocal' && activeTab === 'vocal' ? 'learn' : undefined}
            initialWarmUp={destination.tab === 'vocal' && activeTab === 'vocal'}
            onNavigate={navigate}
            sharedAttemptId={sharedAttempt?.tab === activeTab ? sharedAttempt.id : null}
            onSharedAttemptDone={sharedAttemptDone}
            fileToOpenId={fileToOpen?.tab === activeTab ? fileToOpen.id : null}
            onFileOpened={fileOpened}
            onImportScore={importGuitarScore}
            scoreToImport={activeTab === 'guitar' ? scoreToImport : null}
            onScoreImportStarted={scoreImportStarted}
            inviteCode={invite}
            onInviteDone={inviteDone}
            onOpenAttempt={openAttempt}
            onOpenFile={openFile}
            onOpenSessions={openSessions}
            sessionsToOpen={sessionsToOpen?.tab === activeTab ? sessionsToOpen : null}
            onSessionsOpened={sessionsOpened}
            learnProgressVersion={learnProgressVersion}
            myFilesVersion={myFilesVersion}
          />
        </main>

        <div id="onboarding-tip-dock" />
        <nav className="tab-bar" aria-label="Main navigation">
          <span className="studio-brand"><i aria-hidden="true" />harmonic</span>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab-button ${activeTab === tab.id ? 'active' : ''}`}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => navigate(tab.id)}
            >
              <span className="tab-icon" aria-hidden="true">
                <tab.Icon />
              </span>
              <span className="tab-label">{tab.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </OnboardingProvider>
  )
}

export default App
