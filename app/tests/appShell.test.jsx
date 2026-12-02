// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AppShell from '../src/shell/AppShell.jsx'
import { LAST_APP_KEY } from '../src/shell/appRoute.js'
import { readOnboarding, setWelcome } from '../src/ui/onboarding/onboardingStore.js'

const session = vi.hoisted(() => ({ current: {} }))
vi.mock('../src/auth/useSession.js', () => ({ useSession: () => session.current }))
vi.mock('../src/tabs/guitar/learn/useLearnProgressSync.js', () => ({ useLearnProgressSync: () => 0 }))
vi.mock('../src/tabs/home/useMyFilesSync.js', () => ({ useMyFilesSync: () => 0 }))
vi.mock('../src/lib/supabaseClient.js', () => ({ supabase: {} }))
vi.mock('../src/tabs/home/useHomeData.js', () => ({
  useHomeData: () => ({
    data: {
      friends: [],
      inbox: [],
      sent: [
        { attempt_id: 'a-guitar', instrument: 'guitar', song_title: 'Riff', accuracy: 80, created_at: '2026-11-01T00:00:00Z', recipients: [] },
        { attempt_id: 'a-voice', instrument: 'voice', song_title: 'Hymn', accuracy: 90, created_at: '2026-11-01T00:00:00Z', recipients: [] },
      ],
    },
    errors: {},
    reload: () => {},
  }),
}))
vi.mock('../src/auth/AccountCard.jsx', () => ({ default: ({ user }) => <p>Account of {user.email}</p> }))
vi.mock('../src/tabs/social/SocialTab.jsx', () => ({
  default: ({ onBack, onNavigate }) => (
    <>
      <h1>Friends page</h1>
      <button type="button" onClick={onBack}>Back from friends</button>
      <button type="button" onClick={() => onNavigate('home')}>Sign in from friends</button>
    </>
  ),
}))

// A stand-in instrument tab with the calls the real tabs make.
function Tab({ onNavigate, sharedAttemptId }) {
  return (
    <>
      <h1>Main {sharedAttemptId}</h1>
      <button type="button" onClick={() => onNavigate('home')}>Account chip</button>
      <button type="button" onClick={() => onNavigate('guitar')}>To guitar</button>
      <button type="button" onClick={() => onNavigate('vocal')}>To vocal</button>
      <button type="button" onClick={() => onNavigate('social')}>To social</button>
    </>
  )
}

const assign = vi.fn()
const realLocation = window.location

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  // A returning visitor: no welcome, no automatic tips over the screens under test.
  setWelcome('done', { ...readOnboarding(), automaticTips: false })
  // jsdom's location.assign can't be replaced or spied on; a stand-in reads
  // everything else through to the real location (history.replaceState moves it).
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      assign,
      get href() { return realLocation.href },
      get origin() { return realLocation.origin },
      get pathname() { return realLocation.pathname },
      get search() { return realLocation.search },
      get hash() { return realLocation.hash },
    },
  })
})

afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
  assign.mockReset()
  session.current = {}
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

it('remembers which app this tab is in, for the sign-in round trip', () => {
  render(<AppShell instrument="guitar" Main={Tab} />)
  expect(sessionStorage.getItem(LAST_APP_KEY)).toBe('guitar')
})

it('opens the Account page from the account chip and comes back to the app', () => {
  session.current = { configured: true, ready: true, user: null, signInWith: vi.fn() }
  render(<AppShell instrument="vocal" Main={Tab} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account chip' }))
  expect(screen.getByRole('heading', { name: 'Account' })).toBeTruthy()
  expect(screen.getAllByRole('heading', { name: 'Sign in' }).length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: /Vocal/ }))
  expect(screen.getByRole('heading', { name: /^Main/ })).toBeTruthy()
})

it('opens the other app at its own address and stays on this one for its own name', () => {
  render(<AppShell instrument="vocal" Main={Tab} />)
  fireEvent.click(screen.getByRole('button', { name: 'To guitar' }))
  expect(assign).toHaveBeenCalledWith('/guitar')
  fireEvent.click(screen.getByRole('button', { name: 'To vocal' }))
  expect(assign).toHaveBeenCalledOnce()
  expect(screen.getByRole('heading', { name: /^Main/ })).toBeTruthy()
})

it('goes to Friends and back to the Account page', () => {
  session.current = { configured: true, ready: true, user: null, signInWith: vi.fn() }
  render(<AppShell instrument="guitar" Main={Tab} />)
  fireEvent.click(screen.getByRole('button', { name: 'To social' }))
  expect(screen.getByRole('heading', { name: 'Friends page' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back from friends' }))
  expect(screen.getByRole('heading', { name: 'Account' })).toBeTruthy()
})

it('opens this instrument’s shared attempt here and the other instrument’s in the other app', () => {
  session.current = { configured: true, ready: true, user: { id: 'me', email: 'me@example.com' }, signOut: vi.fn() }
  render(<AppShell instrument="vocal" Main={Tab} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account chip' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Sent' }))
  const opens = screen.getAllByRole('button', { name: /^Open/ })
  fireEvent.click(opens[0])
  expect(assign).toHaveBeenCalledWith(expect.stringMatching(/\/guitar\?attempt=a-guitar&instrument=guitar$/))
  fireEvent.click(opens[1])
  expect(screen.getByRole('heading', { name: 'Main a-voice' })).toBeTruthy()
})

it('opens the Account page with the reason when a sign-in bounced back', () => {
  session.current = { configured: true, ready: true, user: null, signInWith: vi.fn() }
  window.history.replaceState(null, '', '/guitar?error=access_denied&error_description=Cancelled')
  render(<AppShell instrument="guitar" Main={Tab} />)
  expect(screen.getByRole('heading', { name: 'Account' })).toBeTruthy()
  expect(window.location.search).toBe('')
})
