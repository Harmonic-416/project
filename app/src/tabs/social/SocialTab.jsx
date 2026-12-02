import HelpControl from '../../ui/onboarding/HelpControl.jsx'
import TipAnchor from '../../ui/onboarding/Tip.jsx'
import { useEffect, useRef, useState } from 'react'
import '../home/HomeTab.css'
import '../home/HomePage.css'
import './SocialTab.css'
import { acceptInvite, formatHandle } from '@backend/friends'
import { supabase } from '../../lib/supabaseClient.js'
import SocialFriends from './SocialFriends.jsx'
import SocialProfile from './SocialProfile.jsx'
import { useHomeData } from '../home/useHomeData.js'
import { PeopleIcon } from './socialIcons.jsx'
import { BackIcon } from '../home/homeIcons.jsx'
import { useUsageScreen } from '../../usage/useUsage.js'

const PARTS = ['profile', 'friends']

/**
 * Friends: your name#tag and invite link, adding someone by name#tag, your
 * friends, requests asking you, and requests you sent. Each app opens it from
 * its Account page (shell/AccountPage.jsx), where the attempts you send or get
 * are; `onBack` returns there.
 *
 * `inviteCode` is an invite link being opened (shell/AppShell.jsx): once
 * signed in it makes you friends with whoever sent it.
 */
function SocialTab({ auth, onNavigate, onBack, inviteCode, onInviteDone }) {
  const { user, configured, ready } = auth
  const signedIn = Boolean(configured && ready && user)
  // The banner outlives the pending invite, so its result stays readable
  // after App has forgotten the code.
  const [inviteShown, setInviteShown] = useState(inviteCode)
  useUsageScreen('social')

  return (
    <div className="home-page social-page">
      <div className="home-tab social-tab">
        {onBack && (
          <button type="button" className="hp-back" onClick={onBack}>
            <BackIcon /> Account
          </button>
        )}
        <TipAnchor id="social.overview" ready={!inviteShown}>
          <header className="hm-hero social-tab__header">
            <span className="hm-hero__badge" aria-hidden="true"><PeopleIcon /></span>
            <div>
              <h1 className="hm-hero__title">Friends</h1>
              <p className="hm-hero__subtitle">Send your attempts to friends and get feedback on them.</p>
            </div>
            <HelpControl />
          </header>
        </TipAnchor>

        {inviteShown && configured && (
          <InviteBanner
            code={inviteShown}
            signedIn={signedIn}
            ready={ready}
            onDone={onInviteDone}
            onDismiss={() => setInviteShown(null)}
          />
        )}

        {!configured ? (
          <div className="social-card social-signed-out">
            <span className="social-empty__icon" aria-hidden="true"><PeopleIcon /></span>
            <h2>Friends are unavailable</h2>
            <p>Sign-in is turned off for this copy of Harmonic.</p>
          </div>
        ) : !ready ? (
          <p className="home-tab__hint">Checking your sign-in…</p>
        ) : signedIn ? (
          <SignedInSocial user={user} inviteCode={inviteCode} />
        ) : (
          <div className="social-card social-signed-out">
            <span className="social-empty__icon" aria-hidden="true">
              <PeopleIcon />
            </span>
            <h2>Practice is better with friends</h2>
            <p>People you add will appear here after you sign in.</p>
            <button type="button" className="social-button" onClick={() => onNavigate('home')}>
              Sign in
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function SignedInSocial({ user, inviteCode }) {
  const { data, errors, reload } = useHomeData(user.id, PARTS)

  // Accepting an invite (InviteBanner) changes the friends list.
  const hadInvite = useRef(Boolean(inviteCode))
  useEffect(() => {
    if (hadInvite.current && !inviteCode) reload('friends')
    hadInvite.current = Boolean(inviteCode)
  }, [inviteCode, reload])

  const friends = data.friends
  const count = (kind) => (friends ? friends.filter((f) => f.kind === kind).length : null)
  const counts = { friends: count('friend'), requests: count('incoming'), sent: count('outgoing') }

  return (
    <>
      <SocialProfile
        user={user}
        profile={data.profile}
        error={errors.profile}
        counts={counts}
        onChanged={() => reload('profile')}
      />
      <SocialFriends me={data.profile} friends={friends} error={errors.friends} onChanged={() => reload('friends')} />
    </>
  )
}

/** Opening someone's invite link: sign in, then you're friends. */
function InviteBanner({ code, signedIn, ready, onDone, onDismiss }) {
  const [state, setState] = useState({ phase: 'waiting' }) // waiting | working | done | error
  const started = useRef(false)

  useEffect(() => {
    if (!signedIn || started.current) return
    started.current = true
    setState({ phase: 'working' })
    acceptInvite(supabase, code)
      .then((result) => setState({ phase: 'done', result }))
      .catch((err) => setState({ phase: 'error', error: err.message }))
      .finally(() => onDone())
  }, [signedIn, code, onDone])

  if (!ready) return null
  if (!signedIn) {
    return (
      <div className="home-banner" role="status">
        <span>
          <strong>You’ve been invited to be friends.</strong> Sign in from your Account page to accept.
        </span>
      </div>
    )
  }
  if (state.phase === 'working') return <div className="home-banner">Adding your friend…</div>
  const close = (
    <button type="button" className="home-banner__close" aria-label="Dismiss" onClick={onDismiss}>
      ×
    </button>
  )
  if (state.phase === 'error') {
    return (
      <div className="home-banner home-banner--error" role="alert">
        <span>{state.error}</span>
        {close}
      </div>
    )
  }
  if (state.phase === 'done') {
    const { result } = state
    const name = formatHandle(result) ?? 'them'
    const text =
      result.result === 'self'
        ? 'That’s your own invite link. Send it to a friend!'
        : result.result === 'already_friends'
          ? `You and ${name} are already friends.`
          : `You and ${name} are now friends.`
    return (
      <div className="home-banner home-banner--done" role="status">
        <span>{text}</span>
        {close}
      </div>
    )
  }
  return null
}

export default SocialTab
