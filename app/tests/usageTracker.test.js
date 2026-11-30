import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USAGE_SCREENS } from '@backend/usage'
import { USAGE_TIMING, createUsageTracker, usageOptedOut } from '../src/usage/usageTracker.js'
import { guitarScreen, guitarSongScreen, vocalScreen } from '../src/usage/usageScreens.js'

const SECOND = 1000
const MINUTE = 60 * SECOND

function setup({ visible = true, online = true, sendImpl } = {}) {
  const calls = []
  const state = { visible, online }
  const send = vi.fn((entry, options) => {
    calls.push({ ...entry, keepalive: options.keepalive })
    return sendImpl ? sendImpl(entry, options) : Promise.resolve()
  })
  const tracker = createUsageTracker({
    send,
    isVisible: () => state.visible,
    isOnline: () => state.online,
  })
  return { tracker, send, calls, state }
}

// Advance time with someone touching the page every `every` ms.
function busy(tracker, ms, every = 30 * SECOND) {
  for (let left = ms; left > 0; left -= every) {
    vi.advanceTimersByTime(Math.min(every, left))
    tracker.interaction()
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('usage tracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('counts nothing until started (signed out)', () => {
    const { tracker, send } = setup()
    tracker.setScreen('home')
    busy(tracker, 5 * MINUTE)
    tracker.pageHide()
    expect(send).not.toHaveBeenCalled()
    expect(tracker.pendingSeconds()).toEqual({})
  })

  it('flushes about once a minute while active, with the visit on the first call', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 59 * SECOND, 10 * SECOND)
    expect(calls).toEqual([]) // nothing before a minute has passed
    busy(tracker, 2 * MINUTE, 10 * SECOND) // to 2:59
    expect(calls.length).toBe(2) // ticks are 15 s apart, sends at most one a minute
    expect(calls[0]).toMatchObject({ screen: 'home', visit: true, keepalive: false })
    expect(calls[0].seconds).toBeGreaterThanOrEqual(60)
    expect(calls[0].seconds).toBeLessThanOrEqual(USAGE_TIMING.maxSeconds)
    expect(calls[1]).toMatchObject({ screen: 'home', visit: false })
    const sent = calls.reduce((sum, c) => sum + c.seconds, 0)
    expect(sent + tracker.pendingSeconds().home).toBe(179)
  })

  it('credits at most the idle allowance for a tab left open', async () => {
    const { tracker, calls } = setup()
    tracker.setScreen('guitar.tuner')
    tracker.start('u1')
    vi.advanceTimersByTime(8 * 60 * MINUTE) // overnight, visible, untouched
    await settle()
    const total = calls.reduce((sum, c) => sum + c.seconds, 0) + (tracker.pendingSeconds()['guitar.tuner'] ?? 0)
    expect(total).toBe(USAGE_TIMING.idleMs / SECOND)
    // Coming back: counting starts again from the touch.
    tracker.interaction()
    vi.advanceTimersByTime(30 * SECOND)
    const after = calls.reduce((sum, c) => sum + c.seconds, 0) + (tracker.pendingSeconds()['guitar.tuner'] ?? 0)
    expect(after).toBe(total + 30)
  })

  it('counts nothing while the tab is hidden and flushes with keepalive when it hides', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('vocal.song')
    tracker.start('u1')
    busy(tracker, 20 * SECOND, 5 * SECOND)
    tracker.setVisible(false)
    expect(calls).toEqual([{ screen: 'vocal.song', seconds: 20, visit: true, keepalive: true }])
    busy(tracker, 10 * MINUTE)
    expect(tracker.pendingSeconds()).toEqual({})
    tracker.setVisible(true)
    vi.advanceTimersByTime(15 * SECOND)
    const sentSince = calls.slice(1).reduce((sum, c) => sum + c.seconds, 0)
    expect(sentSince + tracker.pendingSeconds()['vocal.song']).toBe(15)
  })

  it('starts hidden when the tab is hidden at sign-in', () => {
    const { tracker } = setup({ visible: false })
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 30 * SECOND)
    expect(tracker.pendingSeconds().home ?? 0).toBe(0)
  })

  it('flushes the screen left behind on a screen change; the new screen’s visit waits for its seconds', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 12 * SECOND, 4 * SECOND)
    tracker.setScreen('guitar.songs')
    expect(calls).toEqual([{ screen: 'home', seconds: 12, visit: true, keepalive: false }])
    busy(tracker, 8 * SECOND, 4 * SECOND)
    tracker.setScreen('guitar.song')
    expect(calls[1]).toEqual({ screen: 'guitar.songs', seconds: 8, visit: true, keepalive: false })
    // Same screen reported again (a re-render): no new visit, no flush.
    tracker.setScreen('guitar.song')
    expect(calls.length).toBe(2)
    tracker.pageHide()
    expect(calls[2]).toMatchObject({ screen: 'guitar.song', visit: true, keepalive: true })
  })

  it('counts a quick look as a visit with no seconds', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    tracker.setScreen('social')
    tracker.setScreen('home')
    expect(calls).toEqual([
      { screen: 'home', seconds: 0, visit: true, keepalive: false },
      { screen: 'social', seconds: 0, visit: true, keepalive: false },
    ])
  })

  it('stops on sign-out: sends what is pending with keepalive, then counts nothing', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('vocal.learn')
    tracker.start('u1')
    busy(tracker, 25 * SECOND, 5 * SECOND)
    tracker.stop()
    expect(calls).toEqual([{ screen: 'vocal.learn', seconds: 25, visit: true, keepalive: true }])
    expect(tracker.running).toBe(false)
    busy(tracker, 5 * MINUTE)
    tracker.setScreen('home')
    tracker.pageHide()
    expect(calls.length).toBe(1)
  })

  it('a quick stop/start for the same user on the same screen (StrictMode) is one visit', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    tracker.stop()
    tracker.start('u1')
    tracker.pageHide()
    expect(calls.filter((c) => c.visit).length).toBe(1)
    tracker.stop()
    tracker.start('u2') // someone else signs in on the same screen: their visit
    tracker.pageHide()
    expect(calls.filter((c) => c.visit).length).toBe(2)
  })

  it('never sends more than the server’s per-call clamp, and holds time while offline', () => {
    const { tracker, calls, state } = setup({ online: false })
    tracker.setScreen('guitar.learn')
    tracker.start('u1')
    busy(tracker, 10 * MINUTE)
    expect(calls).toEqual([])
    expect(tracker.pendingSeconds()['guitar.learn']).toBe(USAGE_TIMING.maxSeconds)
    state.online = true
    tracker.pageHide()
    expect(calls).toEqual([{ screen: 'guitar.learn', seconds: 90, visit: true, keepalive: true }])
  })

  it('puts failed seconds back and backs off instead of retrying at once', async () => {
    let fail = true
    const { tracker, calls } = setup({ sendImpl: () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve()) })
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 61 * SECOND, 10 * SECOND)
    expect(calls.length).toBe(1)
    await settle()
    expect(tracker.pendingSeconds().home).toBeGreaterThanOrEqual(60)
    // Within the back-off nothing is sent, not even on a screen change.
    busy(tracker, 50 * SECOND, 10 * SECOND)
    tracker.setScreen('social')
    expect(calls.length).toBe(1)
    fail = false
    busy(tracker, 30 * SECOND, 10 * SECOND) // past the minute's back-off
    expect(calls.length).toBeGreaterThan(1)
    expect(calls[1]).toMatchObject({ screen: 'home', visit: true })
  })

  it('swallows a send that throws', () => {
    const { tracker } = setup({ sendImpl: () => { throw new Error('boom') } })
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 5 * SECOND)
    expect(() => tracker.pageHide()).not.toThrow()
  })

  it('a failure after sign-out does not carry time into the next sign-in', async () => {
    let reject
    const { tracker, calls } = setup({ sendImpl: () => new Promise((_, r) => { reject = r }) })
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 30 * SECOND, 5 * SECOND)
    tracker.stop()
    tracker.start('u2')
    reject(new Error('late'))
    await settle()
    tracker.pageHide()
    expect(calls.slice(1).every((c) => c.seconds === 0)).toBe(true)
  })
})

describe('Do Not Track / Global Privacy Control', () => {
  it('reads either signal', () => {
    expect(usageOptedOut({ doNotTrack: '1' }, {})).toBe(true)
    expect(usageOptedOut({}, { doNotTrack: '1' })).toBe(true)
    expect(usageOptedOut({ globalPrivacyControl: true }, {})).toBe(true)
    expect(usageOptedOut({ doNotTrack: '0' }, {})).toBe(false)
    expect(usageOptedOut({ doNotTrack: 'unspecified' }, {})).toBe(false)
    expect(usageOptedOut({}, {})).toBe(false)
  })
})

describe('usage screens', () => {
  it('names only screens on the allow-list', () => {
    const named = new Set([
      ...['song', 'learn', 'exercises', 'tuner'].map(guitarScreen).filter(Boolean),
      guitarSongScreen(),
      guitarSongScreen({ songOpen: true }),
      guitarSongScreen({ sessions: true, songOpen: true }),
      guitarSongScreen({ shared: true }),
      ...['library', 'search', 'detail', 'sessions', 'sections', 'shared', 'unknown'].map((v) => vocalScreen('songs', v)),
      vocalScreen('learn', 'detail'),
      vocalScreen('compose', 'library'),
      'home',
      'social',
    ])
    for (const screen of named) expect(USAGE_SCREENS).toContain(screen)
    // and every listed screen is reachable from the app
    expect([...named].sort()).toEqual([...USAGE_SCREENS].sort())
  })

  it('leaves Guitar → Songs to GuitarSong', () => {
    expect(guitarScreen('song')).toBeNull()
    expect(guitarSongScreen({ songOpen: true })).toBe('guitar.song')
    expect(guitarSongScreen({ shared: true, songOpen: true })).toBe('guitar.shared')
  })
})
