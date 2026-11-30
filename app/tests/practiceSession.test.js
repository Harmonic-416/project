import { describe, expect, it, vi } from 'vitest'
import {
  IDLE_MS,
  RECORDING_BUDGET_BYTES,
  budgetOf,
  debounce,
  endTimeFor,
  fitsBudget,
  formatBytes,
  groupBySession,
  groupSessionsBySong,
  isIdle,
  keepByDefault,
  lastActivityOf,
  msUntilIdle,
  resumable,
  rollover,
  sessionLength,
  sessionSummary,
  isPassageAttempt,
  passageBars,
} from '../src/tabs/vocal/practice/practiceSession.js'

const T0 = Date.parse('2026-10-20T10:00:00Z')
const minutes = (n) => n * 60 * 1000
const at = (n) => new Date(T0 + minutes(n)).toISOString()

const session = (startMin, attemptMins = [], extra = {}) => ({
  id: 's',
  started_at: at(startMin),
  ended_at: null,
  attempts: attemptMins.map((m, i) => ({ id: `a${i}`, created_at: at(m), accuracy: 50 })),
  ...extra,
})

describe('session boundaries', () => {
  it('last activity is the start, or the latest attempt', () => {
    expect(lastActivityOf(session(0))).toBe(T0)
    expect(lastActivityOf(session(0, [5, 12, 9]))).toBe(T0 + minutes(12))
  })

  it('a session is idle 30 minutes after its last attempt, not after its start', () => {
    const s = session(0, [10])
    expect(isIdle(s, T0 + minutes(39))).toBe(false)
    expect(isIdle(s, T0 + minutes(40))).toBe(true)
    expect(isIdle(session(0), T0 + minutes(29))).toBe(false)
    expect(isIdle(session(0), T0 + minutes(30))).toBe(true)
    expect(IDLE_MS).toBe(minutes(30))
  })

  it('ends now while active, at the last activity once idle', () => {
    const s = session(0, [10])
    expect(endTimeFor(s, T0 + minutes(20))).toBe(at(20))
    expect(endTimeFor(s, T0 + minutes(120))).toBe(at(10))
  })

  it('rollover: start without a session, reuse while active, roll over when idle', () => {
    expect(rollover(null, T0)).toEqual({ action: 'start' })
    expect(rollover(session(0, [], { ended_at: at(5) }), T0 + minutes(6))).toEqual({ action: 'start' })
    expect(rollover(session(0, [3]), T0 + minutes(32))).toEqual({ action: 'reuse' })
    expect(rollover(session(0, [3]), T0 + minutes(33))).toEqual({ action: 'rollover', endedAt: at(3) })
  })

  it('resumes a session active or ended within the idle window, not one older than that', () => {
    expect(resumable(null, T0)).toBe(false)
    const open = session(0, [10])
    expect(resumable(open, T0 + minutes(39))).toBe(true)
    expect(resumable(open, T0 + minutes(40))).toBe(false)
    const ended = session(0, [10], { ended_at: at(20) })
    expect(resumable(ended, T0 + minutes(49))).toBe(true)
    expect(resumable(ended, T0 + minutes(50))).toBe(false)
    expect(resumable(session(0), T0 + minutes(29))).toBe(true)
  })

  it('counts down to idle', () => {
    expect(msUntilIdle(session(0, [10]), T0 + minutes(25))).toBe(minutes(15))
    expect(msUntilIdle(session(0, [10]), T0 + minutes(50))).toBe(0)
  })

  it('formats a session length', () => {
    expect(sessionLength(session(0, [], { ended_at: at(12) }))).toBe('12 min')
    expect(sessionLength(session(0, [], { ended_at: at(65) }))).toBe('1 h 05 min')
    expect(sessionLength(session(0), T0 + minutes(7))).toBe('7 min')
  })
})

describe('grouping', () => {
  it('puts attempts under their session oldest first and keeps session order; the rest are orphans', () => {
    const sessions = [
      { id: 'new', started_at: at(60) },
      { id: 'old', started_at: at(0) },
    ]
    const attempts = [
      { id: 'c', session_id: 'new', created_at: at(70) },
      { id: 'a', session_id: 'old', created_at: at(5) },
      { id: 'x', session_id: null, created_at: at(-100) },
      { id: 'b', session_id: 'new', created_at: at(65) },
      { id: 'y', session_id: 'gone', created_at: at(-50) },
    ]
    const { sessions: grouped, orphans } = groupBySession(sessions, attempts)
    expect(grouped.map((s) => s.id)).toEqual(['new', 'old'])
    expect(grouped[0].attempts.map((a) => a.id)).toEqual(['b', 'c'])
    expect(grouped[1].attempts.map((a) => a.id)).toEqual(['a'])
    expect(orphans.map((a) => a.id)).toEqual(['y', 'x'])
  })

  it('groups sessions by song with a summary, most recently practised song first', () => {
    const attempt = (m, accuracy) => ({ id: `a${m}`, created_at: at(m), accuracy })
    const grouped = groupSessionsBySong([
      { id: 'ode-2', song_id: 'ode', song_title: 'Ode to Joy', instrument: 'voice', started_at: at(300), ended_at: at(320), attempts: [attempt(305, 70), attempt(315, 82.26)] },
      { id: 'scale-1', song_id: null, song_fingerprint: 'f'.repeat(64), song_title: 'C Major Scale', instrument: 'voice', started_at: at(400), ended_at: null, attempts: [attempt(410, 50)] },
      { id: 'ode-1', song_id: 'ode', song_title: 'Ode to Joy', instrument: 'voice', started_at: at(0), ended_at: at(30), attempts: [attempt(10, 60)] },
      { id: 'empty', song_id: 'ode', song_title: 'Ode to Joy', instrument: 'voice', started_at: at(500), ended_at: null, attempts: [] },
    ])
    expect(grouped.map((g) => g.song_title)).toEqual(['C Major Scale', 'Ode to Joy'])
    const ode = grouped[1]
    expect(ode.key).toBe('voice:ode')
    expect(ode.sessions.map((s) => s.id)).toEqual(['ode-2', 'ode-1'])
    expect(ode.summary).toEqual({ times: 2, attempts: 3, best: 82.3, lastPractised: at(320) })
    expect(grouped[0].summary).toEqual({ times: 1, attempts: 1, best: 50, lastPractised: at(410) })
    expect(groupSessionsBySong([])).toEqual([])
  })

  it('never counts a take of selected bars as the song’s best', () => {
    const whole = { id: 'w', created_at: at(10), accuracy: 64, instrument: 'voice', verdicts: ['hit', 'miss', 'hit'] }
    const passage = { id: 'p', created_at: at(20), accuracy: 100, instrument: 'voice', verdicts: [null, 'hit', null] }
    expect(isPassageAttempt(passage)).toBe(true)
    expect(isPassageAttempt(whole)).toBe(false)
    expect(isPassageAttempt({ ...passage, instrument: 'guitar' })).toBe(false) // guitar says so with full_run
    expect(isPassageAttempt({ ...passage, verdicts: null })).toBe(false) // older attempts: no way to tell
    const [song] = groupSessionsBySong([
      { id: 's', song_id: 'amazing', song_title: 'Amazing Grace', instrument: 'voice', started_at: at(0), ended_at: at(30), attempts: [whole, passage] },
    ])
    expect(song.summary).toMatchObject({ attempts: 2, best: 64 })
    expect(sessionSummary([passage]).best).toBeNull()
    expect(sessionSummary([passage, whole])).toMatchObject({ best: 64, latest: 64 })
  })

  it('names the bars a passage take covered', () => {
    expect(passageBars([null, 'hit', 'miss', null], [1, 2, 3, 4])).toEqual({ first: 2, last: 3 })
    expect(passageBars([null, 'hit'], [1])).toBeNull() // bars remembered for another version of the song
  })

  it('summarises a session', () => {
    expect(sessionSummary([])).toBeNull()
    expect(
      sessionSummary([
        { accuracy: '60.04', recording_path: 'u/a.webm' },
        { accuracy: 80, recording_path: null },
        { accuracy: 70, recording_path: 'u/c.webm' },
      ]),
    ).toEqual({ attempts: 3, best: 80, latest: 70, mean: 70, recordings: 2 })
  })
})

describe('recording budget', () => {
  it('is 100 MB and reports what is left', () => {
    expect(RECORDING_BUDGET_BYTES).toBe(100 * 1024 * 1024)
    const b = budgetOf(30 * 1024 * 1024)
    expect(b.remaining).toBe(70 * 1024 * 1024)
    expect(b.fraction).toBeCloseTo(0.3)
    expect(b.full).toBe(false)
    expect(budgetOf(RECORDING_BUDGET_BYTES + 5).full).toBe(true)
    expect(budgetOf(null).used).toBe(0)
  })

  it('fits while the remaining budget covers the recording', () => {
    expect(fitsBudget(1_000_000, 99 * 1024 * 1024)).toBe(true)
    expect(fitsBudget(1_100_000, 99 * 1024 * 1024)).toBe(false)
    expect(fitsBudget(0, 0)).toBe(false)
    expect(fitsBudget(10, 0, 5)).toBe(false)
  })

  it('keeps the recording by default while it fits; unknown usage counts as empty', () => {
    expect(keepByDefault(500_000, { used_bytes: 0, cap_bytes: RECORDING_BUDGET_BYTES })).toBe(true)
    expect(keepByDefault(500_000, { used_bytes: RECORDING_BUDGET_BYTES - 1000, cap_bytes: RECORDING_BUDGET_BYTES })).toBe(false)
    expect(keepByDefault(500_000, null)).toBe(true)
    expect(keepByDefault(RECORDING_BUDGET_BYTES + 1, null)).toBe(false)
    expect(keepByDefault(0, { used_bytes: 0, cap_bytes: RECORDING_BUDGET_BYTES })).toBe(false)
    expect(keepByDefault(500_000, { used: 0, cap: RECORDING_BUDGET_BYTES })).toBe(true)
  })

  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(900)).toBe('900 B')
    expect(formatBytes(512 * 1024)).toBe('512 KB')
    expect(formatBytes(3.44 * 1024 * 1024)).toBe('3.4 MB')
    expect(formatBytes(RECORDING_BUDGET_BYTES)).toBe('100 MB')
  })
})

describe('debounce (autosave)', () => {
  it('runs once with the last arguments after the wait, and can flush or cancel', () => {
    vi.useFakeTimers()
    try {
      const save = vi.fn()
      const autosave = debounce(save, 600)
      autosave('a')
      autosave('ab')
      vi.advanceTimersByTime(599)
      expect(save).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(save).toHaveBeenCalledTimes(1)
      expect(save).toHaveBeenCalledWith('ab')

      autosave('abc')
      autosave.flush()
      expect(save).toHaveBeenLastCalledWith('abc')
      autosave.flush() // nothing pending
      expect(save).toHaveBeenCalledTimes(2)

      autosave('dropped')
      autosave.cancel()
      vi.advanceTimersByTime(1000)
      expect(save).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
