import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { USAGE_MODALS, USAGE_SCREENS } from '@backend/usage'
import { USAGE_TIMING, createUsageTracker, usageOptedOut } from '../src/usage/usageTracker.js'
import { guitarScreen, guitarSongScreen, vocalScreen } from '../src/usage/usageScreens.js'

const SECOND = 1000
const MINUTE = 60 * SECOND

// `calls` is what was sent without the session id (most tests are about time
// and visits); `sessions` is the id each call carried, in the same order.
function setup({ visible = true, online = true, sendImpl, store } = {}) {
  const calls = []
  const sessions = []
  const state = { visible, online }
  let made = 0
  const send = vi.fn((entry, options) => {
    const { session, ...rest } = entry
    calls.push({ ...rest, keepalive: options.keepalive })
    sessions.push(session)
    return sendImpl ? sendImpl(entry, options) : Promise.resolve()
  })
  const tracker = createUsageTracker({
    send,
    isVisible: () => state.visible,
    isOnline: () => state.online,
    newId: () => `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`,
    ...(store ? { sessionStore: store } : {}),
  })
  return { tracker, send, calls, sessions, state }
}

const sessionNo = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function memoryStore(initial = null) {
  const store = { value: initial, load: () => store.value, save: (next) => { store.value = next } }
  return store
}

// Advance time with someone touching the page every `every` ms.
function busy(tracker, ms, every = 30 * SECOND) {
  for (let left = ms; left > 0; left -= every) {
    vi.advanceTimersByTime(Math.min(every, left))
    tracker.interaction()
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('usage tracker: dialogs, playing and sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('credits time in a dialog to the dialog, not the screen under it', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('vocal.song')
    tracker.start('u1')
    busy(tracker, 10 * SECOND, 5 * SECOND)
    tracker.openModal('modal.vocal.settings')
    busy(tracker, 20 * SECOND, 5 * SECOND)
    tracker.closeModal('modal.vocal.settings')
    busy(tracker, 5 * SECOND, 5 * SECOND)
    tracker.pageHide()
    expect(calls).toEqual([
      { screen: 'vocal.song', seconds: 10, visit: true, keepalive: false }, // sent when the dialog opened
      { screen: 'modal.vocal.settings', seconds: 20, visit: true, keepalive: false }, // sent when it closed
      { screen: 'vocal.song', seconds: 5, visit: false, keepalive: true }, // back on the screen: not a new visit
    ])
  })

  it('counts each opening of a dialog as a visit, and ignores a close that was never opened', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('guitar.learn')
    tracker.start('u1')
    tracker.closeModal('modal.guitar.chords')
    for (let i = 0; i < 2; i += 1) {
      tracker.openModal('modal.guitar.chords')
      tracker.openModal('modal.guitar.chords') // a second report of the same dialog changes nothing
      busy(tracker, 4 * SECOND, 2 * SECOND)
      tracker.closeModal('modal.guitar.chords')
    }
    const dialog = calls.filter((c) => c.screen === 'modal.guitar.chords')
    expect(dialog).toEqual([
      { screen: 'modal.guitar.chords', seconds: 4, visit: true, keepalive: false },
      { screen: 'modal.guitar.chords', seconds: 4, visit: true, keepalive: false },
    ])
  })

  it('keeps counting hands-free while something is playing, up to half an hour', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('vocal.song')
    tracker.start('u1')
    const release = tracker.hold()
    vi.advanceTimersByTime(10 * MINUTE) // singing along, nobody touches the page
    release()
    tracker.pageHide()
    expect(calls.reduce((sum, c) => sum + c.seconds, 0)).toBe(10 * 60)

    calls.length = 0
    tracker.interaction()
    tracker.hold() // never released: a song left looping
    vi.advanceTimersByTime(3 * 60 * MINUTE)
    tracker.pageHide()
    const looped = calls.reduce((sum, c) => sum + c.seconds, 0)
    expect(looped).toBeGreaterThanOrEqual(USAGE_TIMING.holdMs / SECOND - 1)
    expect(looped).toBeLessThanOrEqual(USAGE_TIMING.holdMs / SECOND)
  })

  it('goes back to the two-minute rule once the playing stops', () => {
    const { tracker, calls } = setup()
    tracker.setScreen('guitar.song')
    tracker.start('u1')
    const release = tracker.hold()
    vi.advanceTimersByTime(5 * MINUTE)
    release()
    release() // releasing twice is harmless
    vi.advanceTimersByTime(60 * MINUTE) // walked away
    tracker.pageHide()
    expect(calls.reduce((sum, c) => sum + c.seconds, 0)).toBe(5 * 60 + USAGE_TIMING.idleMs / SECOND)
  })

  it('sends one session id for a sitting and a new one after half an hour away', () => {
    const { tracker, calls, sessions } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 3 * MINUTE)
    tracker.setScreen('guitar.tuner')
    busy(tracker, 3 * MINUTE)
    expect(new Set(sessions)).toEqual(new Set([sessionNo(1)]))

    vi.advanceTimersByTime(45 * MINUTE) // away
    const before = calls.length
    busy(tracker, 2 * MINUTE)
    tracker.pageHide()
    expect(tracker.sessionId).toBe(sessionNo(2))
    const later = calls.slice(before).map((c, i) => ({ ...c, session: sessions[before + i] }))
    // What was counted before leaving stays with the first session; coming back is a visit in the second.
    expect(later.filter((c) => c.session === sessionNo(1)).every((c) => !c.visit)).toBe(true)
    const second = later.filter((c) => c.session === sessionNo(2))
    expect(second.every((c) => c.screen === 'guitar.tuner')).toBe(true)
    expect(second.some((c) => c.visit)).toBe(true)
    // busy() touches the page every 30 s, so the first 30 s back are not counted yet.
    expect(second.reduce((sum, c) => sum + c.seconds, 0)).toBe(90)
  })

  it('a short break does not start a new session', () => {
    const { tracker, sessions } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 2 * MINUTE)
    vi.advanceTimersByTime(20 * MINUTE)
    busy(tracker, 2 * MINUTE)
    tracker.pageHide()
    expect(new Set(sessions)).toEqual(new Set([sessionNo(1)]))
  })

  it('carries on the stored session after a reload, but not another user’s or an old one', () => {
    const t = Date.now()
    const recent = { user: 'u1', id: '11111111-1111-4111-8111-111111111111', last: t - 5 * MINUTE }

    const same = setup({ store: memoryStore(recent) })
    same.tracker.setScreen('home')
    same.tracker.start('u1')
    expect(same.tracker.sessionId).toBe(recent.id)

    const otherUser = setup({ store: memoryStore(recent) })
    otherUser.tracker.start('u2')
    expect(otherUser.tracker.sessionId).toBe(sessionNo(1))

    const old = setup({ store: memoryStore({ ...recent, last: t - 31 * MINUTE }) })
    old.tracker.start('u1')
    expect(old.tracker.sessionId).toBe(sessionNo(1))

    const junk = setup({ store: memoryStore({ user: 'u1', id: 'not-a-uuid', last: t }) })
    junk.tracker.start('u1')
    expect(junk.tracker.sessionId).toBe(sessionNo(1))
  })

  it('stores the session as it goes and survives a store that throws', () => {
    const store = memoryStore()
    const { tracker } = setup({ store })
    tracker.setScreen('home')
    tracker.start('u1')
    busy(tracker, 3 * MINUTE)
    expect(store.value).toMatchObject({ user: 'u1', id: sessionNo(1) })
    expect(store.value.last).toBeGreaterThan(Date.now() - 2 * MINUTE)

    const broken = { load: () => { throw new Error('blocked') }, save: () => { throw new Error('full') } }
    const second = setup({ store: broken })
    second.tracker.setScreen('home')
    expect(() => {
      second.tracker.start('u1')
      busy(second.tracker, 3 * MINUTE)
      second.tracker.pageHide()
    }).not.toThrow()
    expect(second.calls.reduce((sum, c) => sum + c.seconds, 0)).toBe(180)
  })

  it('does not hand a sitting from one account to the next on the same page', () => {
    const { tracker } = setup()
    tracker.setScreen('home')
    tracker.start('u1')
    const first = tracker.sessionId
    tracker.stop()
    tracker.start('u2')
    expect(tracker.sessionId).not.toBe(first)
  })
})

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

  it('every dialog the app reports is on the allow-list, and every listed dialog is reported', () => {
    const root = join(import.meta.dirname, '../src')
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? walk(path) : /\.(jsx?|tsx?)$/.test(entry.name) ? [path] : []
    })
    const reported = new Set()
    for (const file of walk(root)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/['"](modal\.[a-z.-]+)['"]/g)) reported.add(match[1])
    }
    expect([...reported].sort()).toEqual([...USAGE_MODALS].sort())
  })

  it('leaves Guitar → Songs to GuitarSong', () => {
    expect(guitarScreen('song')).toBeNull()
    expect(guitarSongScreen({ songOpen: true })).toBe('guitar.song')
    expect(guitarSongScreen({ shared: true, songOpen: true })).toBe('guitar.shared')
  })
})
