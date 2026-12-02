import { useState } from 'react'
import AccountCard from '../auth/AccountCard.jsx'
import AuthPanel from '../auth/AuthPanel.jsx'
import TipAnchor from '../ui/onboarding/Tip.jsx'
import SubPage from '../ui/SubPage.jsx'
import { ChevronIcon, PeopleIcon } from '../tabs/home/homeIcons.jsx'
import { InboxSection, SentSection } from '../tabs/home/SharedSection.jsx'
import { useHomeData } from '../tabs/home/useHomeData.js'
import { useUsageScreen } from '../usage/useUsage.js'

const APP_LABEL = { vocal: 'Vocal', guitar: 'Guitar' }
const PARTS = ['friends', 'inbox', 'sent']

/**
 * Each app's Account page, opened from the account chip in the app's header
 * (there is no shared Home any more). Signed out: the sign-in card. Signed
 * in: the account, a way into Friends, and the attempts friends sent you and
 * you sent them. An attempt opens in this app when it's this instrument's,
 * otherwise in the other app (AppShell's `onOpenAttempt`).
 *
 * `notice` is a sign-in error that came back in the address bar.
 */
export default function AccountPage({ app, auth, notice, onBack, onOpenFriends, onOpenAttempt }) {
  const { user, configured, ready } = auth
  const signedIn = Boolean(configured && ready && user)
  // Reported as 'home', the screen this page took over from: usage screens are
  // a database allow-list (migration 0030), and a new name needs a migration.
  useUsageScreen('home')

  return (
    <div className="home-page">
      <div className="home-tab hp">
        <SubPage tip="home.account" title="Account" backLabel={APP_LABEL[app]} onBack={onBack}>
          {!configured ? (
            <p className="hp-muted">
              Sign-in is turned off for this copy of Harmonic. You can still practise with built-in songs and your own files.
            </p>
          ) : !ready ? (
            <p className="hp-muted">Checking your sign-in…</p>
          ) : signedIn ? (
            <SignedInAccount user={user} auth={auth} notice={notice} onOpenFriends={onOpenFriends} onOpenAttempt={onOpenAttempt} />
          ) : (
            <div className="hp-card">
              <p className="hp-muted">Sign in to keep your results, add friends and get feedback on your attempts.</p>
              <AuthPanel onSignInWith={auth.signInWith} notice={notice} />
            </div>
          )}
        </SubPage>
      </div>
    </div>
  )
}

function SignedInAccount({ user, auth, notice, onOpenFriends, onOpenAttempt }) {
  const { data, errors, reload } = useHomeData(user.id, PARTS)
  const [tab, setTab] = useState('received')
  const unseen = data.inbox?.filter((item) => !item.seen_at).length ?? 0

  return (
    <>
      <AccountCard user={user} onSignOut={auth.signOut} notice={notice} />

      <button type="button" className="hp-card hp-quick__card" onClick={onOpenFriends}>
        <span className="hp-card__icon" aria-hidden="true"><PeopleIcon /></span>
        <span className="hp-quick__text">
          <strong>Friends</strong>
          <small>Your invite link, friend requests and the people you practise with</small>
        </span>
        <ChevronIcon />
      </button>

      <TipAnchor id="home.activity">
        <section className="hp-card" aria-labelledby="account-activity">
          <h2 id="account-activity" className="hp-card__title">Shared attempts</h2>
          <div className="hp-tabs" role="tablist" aria-label="Shared attempts">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'received'}
              className={`hp-tab ${tab === 'received' ? 'is-on' : ''}`}
              onClick={() => setTab('received')}
            >
              Received{unseen > 0 && <span className="hp-tab__count">{unseen}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sent'}
              className={`hp-tab ${tab === 'sent' ? 'is-on' : ''}`}
              onClick={() => setTab('sent')}
            >
              Sent
            </button>
          </div>
          <div role="tabpanel">
            {tab === 'received' ? (
              <InboxSection inbox={data.inbox} error={errors.inbox} myId={user.id} onOpenAttempt={onOpenAttempt} onChanged={() => reload('inbox')} />
            ) : (
              <SentSection sent={data.sent} error={errors.sent} friends={data.friends} myId={user.id} onOpenAttempt={onOpenAttempt} />
            )}
          </div>
        </section>
      </TipAnchor>
    </>
  )
}
