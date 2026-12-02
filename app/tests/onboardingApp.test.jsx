// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AppShell from '../src/shell/AppShell.jsx'
import PracticeHeaderControls from '../src/tabs/shared/PracticeHeaderControls.jsx'

const session = vi.hoisted(() => ({ current: {} }))
vi.mock('../src/auth/useSession.js', () => ({ useSession: () => session.current }))
vi.mock('../src/tabs/guitar/learn/useLearnProgressSync.js', () => ({ useLearnProgressSync: () => 0 }))
vi.mock('../src/tabs/home/useMyFilesSync.js', () => ({ useMyFilesSync: () => 0 }))
vi.mock('../src/tabs/social/SocialTab.jsx', () => ({ default: ({ inviteCode }) => <h1>Invite {inviteCode}</h1> }))

const GuitarTab = ({ initialView }) => <><PracticeHeaderControls /><h1>Guitar {initialView}</h1></>
const VocalTab = ({ initialSection, initialWarmUp, sharedAttemptId }) => (
  <><PracticeHeaderControls /><h1>Vocal {initialSection} {initialWarmUp && 'warm-up'} {sharedAttemptId}</h1></>
)
const guitarApp = () => <AppShell instrument="guitar" Main={GuitarTab} />
const vocalApp = () => <AppShell instrument="vocal" Main={VocalTab} />

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

afterEach(() => {
  cleanup()
  session.current = {}
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

it('waits for sign-in before deciding whether to show welcome on a new browser', () => {
  session.current = { ready: false }
  const { rerender } = render(vocalApp())
  expect(screen.queryByRole('dialog')).toBeNull()
  session.current = { ready: true, user: {
    created_at: '2020-01-01T00:00:00Z', last_sign_in_at: '2020-02-01T00:00:00Z',
  } }
  rerender(vocalApp())
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('starts Guitar on its tuner from its own welcome without replaying welcome from the help control', () => {
  window.history.replaceState(null, '', '/guitar')
  render(guitarApp())
  const welcome = screen.getByRole('dialog', { name: 'Welcome to Harmonic Guitar' })
  fireEvent.click(within(welcome).getByRole('button', { name: 'Tune up first' }))
  expect(screen.getByRole('heading', { name: 'Guitar tuner' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Practice help' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Replay welcome' })).toBeNull()
})

it('starts Vocal on its warm-up from its own welcome', () => {
  window.history.replaceState(null, '', '/vocal')
  render(vocalApp())
  const welcome = screen.getByRole('dialog', { name: 'Welcome to Harmonic Vocal' })
  fireEvent.click(within(welcome).getByRole('button', { name: 'Warm up first' }))
  expect(screen.getByRole('heading', { name: /Vocal learn warm-up/ })).toBeTruthy()
})

it('stays on the app’s own songs when the newcomer just looks around', () => {
  window.history.replaceState(null, '', '/guitar')
  render(guitarApp())
  fireEvent.click(screen.getByRole('button', { name: 'Just look around' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Guitar' })).toBeTruthy()
})

it.each([
  ['/vocal?attempt=2d3d064a-5eff-4b74-9840-46bfc2edda7e', /Vocal.*2d3d064a/],
  ['/vocal?invite=a1b2c3d4e5f60718', /Invite.*a1b2c3d4e5f60718/],
])('suppresses welcome on a deep link (%s)', (url, destination) => {
  window.history.replaceState(null, '', url)
  const { unmount } = render(vocalApp())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('heading', { name: destination })).toBeTruthy()
  unmount()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/vocal')
  render(vocalApp())
  expect(screen.getByRole('dialog', { name: 'Welcome to Harmonic Vocal' })).toBeTruthy()
})
