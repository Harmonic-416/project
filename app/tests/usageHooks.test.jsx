// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The tracker wired to the page through the two hooks: signed out nothing is
// counted or sent, Do Not Track turns it off, sign-in counts and sign-out
// sends the rest as the user who was signed in.
// The session id each call carried is kept apart (`sessions`), so the older
// expectations stay about time and visits.
const sent = vi.hoisted(() => ({ rpc: [], keepalive: [], sessions: [] }))
vi.mock('../src/lib/supabaseClient.js', () => ({
  supabase: { cloud: true },
  supabaseConfig: { url: 'http://local.test', anonKey: 'anon' },
  isCloudConfigured: true,
}))
vi.mock('@backend/usage', async (importOriginal) => ({
  ...(await importOriginal()),
  recordUsage: vi.fn(async (_client, { session, ...entry }) => { sent.sessions.push(session); sent.rpc.push(entry) }),
  recordUsageKeepalive: vi.fn(async (target, { session, ...entry }) => {
    sent.sessions.push(session)
    sent.keepalive.push({ token: target.accessToken, ...entry })
  }),
}))

const { useUsageDialog, useUsageHold, useUsageModal, useUsageScreen, useUsageTracking } = await import('../src/usage/useUsage.js')
const { useRef } = await import('react')

function Probe({ auth, screen, modal = null, playing = false }) {
  useUsageTracking(auth)
  useUsageScreen(screen)
  useUsageModal('modal.vocal.settings', modal === 'sheet')
  useUsageHold(playing)
  return modal === 'dialog' ? <NativeDialog /> : null
}

// A native <dialog> opened by attribute, as showModal() does (jsdom has no showModal).
function NativeDialog() {
  const dialog = useRef(null)
  useUsageDialog(dialog, 'modal.guitar.chords')
  return <dialog ref={dialog} data-testid="chords" />
}

const signedIn = (id, token = `token-${id}`) => ({ user: { id }, session: { access_token: token } })
const signedOut = { user: null, session: null }

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

const touch = () => window.dispatchEvent(new Event('pointerdown'))

describe('usage hooks', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'))
    sent.rpc.length = 0
    sent.keepalive.length = 0
    sent.sessions.length = 0
    localStorage.clear()
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => null })
    setVisibility('visible')
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('signed out: nothing is counted or sent', async () => {
    const view = render(<Probe auth={signedOut} screen="home" />)
    for (let i = 0; i < 10; i += 1) {
      act(() => { vi.advanceTimersByTime(30_000); touch() })
    }
    setVisibility('hidden')
    window.dispatchEvent(new Event('pagehide'))
    view.rerender(<Probe auth={signedOut} screen="social" />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(sent.rpc).toEqual([])
    expect(sent.keepalive).toEqual([])
  })

  it('Do Not Track: nothing is sent while signed in', async () => {
    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, get: () => '1' })
    render(<Probe auth={signedIn('u-dnt')} screen="vocal.learn" />)
    for (let i = 0; i < 6; i += 1) {
      act(() => { vi.advanceTimersByTime(30_000); touch() })
    }
    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(sent.rpc).toEqual([])
    expect(sent.keepalive).toEqual([])
  })

  it('signed in: counts, flushes on hide with keepalive, and sign-out sends the rest as that user', async () => {
    const view = render(<Probe auth={signedIn('u1')} screen="guitar.tuner" />)
    act(() => { vi.advanceTimersByTime(20_000); touch() })
    setVisibility('hidden')
    expect(sent.keepalive).toEqual([{ token: 'token-u1', screen: 'guitar.tuner', seconds: 20, visit: true }])

    setVisibility('visible')
    view.rerender(<Probe auth={signedIn('u1')} screen="guitar.learn" />)
    act(() => { vi.advanceTimersByTime(10_000); touch() })
    view.rerender(<Probe auth={signedOut} screen="guitar.learn" />)
    expect(sent.keepalive.at(-1)).toEqual({ token: 'token-u1', screen: 'guitar.learn', seconds: 10, visit: true })

    // Signed out again: further time and events go nowhere.
    const before = sent.rpc.length + sent.keepalive.length
    act(() => { vi.advanceTimersByTime(120_000); touch() })
    setVisibility('hidden')
    window.dispatchEvent(new Event('pagehide'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(sent.rpc.length + sent.keepalive.length).toBe(before)
  })

  it('every call of a sitting carries the same session id, kept in localStorage for a reload', async () => {
    const view = render(<Probe auth={signedIn('u1')} screen="home" />)
    act(() => { vi.advanceTimersByTime(20_000); touch() })
    view.rerender(<Probe auth={signedIn('u1')} screen="social" />)
    // Past a minute, so the store (written at most once a minute) has been written in this test.
    for (let i = 0; i < 5; i += 1) act(() => { vi.advanceTimersByTime(20_000); touch() })
    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(sent.sessions.length).toBeGreaterThanOrEqual(2)
    expect(new Set(sent.sessions).size).toBe(1)
    expect(sent.sessions[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(JSON.parse(localStorage.getItem('harmonic:usage-session'))).toMatchObject({ user: 'u1', id: sent.sessions[0] })
  })

  it('a sheet reported with useUsageModal takes the time while it is open', async () => {
    const view = render(<Probe auth={signedIn('u1')} screen="vocal.song" />)
    act(() => { vi.advanceTimersByTime(10_000); touch() })
    view.rerender(<Probe auth={signedIn('u1')} screen="vocal.song" modal="sheet" />)
    act(() => { vi.advanceTimersByTime(30_000); touch() })
    view.rerender(<Probe auth={signedIn('u1')} screen="vocal.song" />)
    act(() => { vi.advanceTimersByTime(5_000); touch() })
    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(0))
    const all = [...sent.rpc, ...sent.keepalive]
    const total = (screen) => all.filter((e) => e.screen === screen).reduce((sum, e) => sum + e.seconds, 0)
    expect(total('modal.vocal.settings')).toBe(30)
    expect(total('vocal.song')).toBe(15)
  })

  it('a native dialog is counted from when its open attribute appears until it goes', async () => {
    const view = render(<Probe auth={signedIn('u1')} screen="guitar.learn" modal="dialog" />)
    const dialog = view.getByTestId('chords')
    act(() => { vi.advanceTimersByTime(10_000); touch() })
    await act(async () => { dialog.setAttribute('open', ''); await Promise.resolve() })
    act(() => { vi.advanceTimersByTime(12_000); touch() })
    await act(async () => { dialog.removeAttribute('open'); await Promise.resolve() })
    act(() => { vi.advanceTimersByTime(3_000); touch() })
    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(0))
    const all = [...sent.rpc, ...sent.keepalive]
    const total = (screen) => all.filter((e) => e.screen === screen).reduce((sum, e) => sum + e.seconds, 0)
    expect(total('modal.guitar.chords')).toBe(12)
    expect(total('guitar.learn')).toBe(13)
  })

  it('useUsageHold keeps counting through a hands-free stretch', async () => {
    const view = render(<Probe auth={signedIn('u1')} screen="vocal.song" playing />)
    act(() => { vi.advanceTimersByTime(6 * 60_000) }) // six minutes singing, no touch
    view.rerender(<Probe auth={signedIn('u1')} screen="vocal.song" />)
    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(0))
    const all = [...sent.rpc, ...sent.keepalive]
    expect(all.reduce((sum, e) => sum + e.seconds, 0)).toBe(360)
  })
})
