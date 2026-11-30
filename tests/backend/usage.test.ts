import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  USAGE_NAMES,
  USAGE_SCREENS,
  isUsageScreen,
  recordUsage,
  recordUsageKeepalive,
  type UsageEntry,
} from '../../src/lib/usage'
import { hasSupabaseEnv, newClient, newTestUser } from '../helpers'

// Usage analytics (migrations 0030 and 0031): one row per user per day per
// screen or dialog, and one per session, written only through record_usage.
// Needs a project with both applied (locally: the Supabase CLI stack).
const MIGRATION = new URL('../../supabase/migrations/0031_usage_session.sql', import.meta.url)

async function schemaApplied(): Promise<boolean> {
  if (!hasSupabaseEnv) return false
  // Signed out the table is not even readable (42501), which still means it exists.
  const { error } = await newClient().from('usage_session').select('screen').limit(1)
  return !error || error.code === '42501'
}
const schemaReady = await schemaApplied()

/** Today in America/New_York, the day record_usage files under. */
function newYorkToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
}

describe('usage screens (no database)', () => {
  it('the app’s list and the database allow-list are the same', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    // Both tables carry the list; each must match the app's.
    for (const name of ['usage_day_screen_check', 'usage_session_screen_check']) {
      const check = sql.match(new RegExp(`${name} check \\(screen in \\(([^)]*)\\)\\)`))
      expect(check, `${name} not found in 0031`).not.toBeNull()
      const allowed = [...check![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])
      expect([...allowed].sort(), name).toEqual([...USAGE_NAMES].sort())
    }
    expect(new Set(USAGE_NAMES).size).toBe(USAGE_NAMES.length)
    expect(USAGE_SCREENS.length).toBeLessThanOrEqual(20)
    expect(USAGE_NAMES.length).toBeLessThanOrEqual(40)
  })

  it('sends the session id only when it is a UUID', async () => {
    const bodies: unknown[] = []
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    const target = { url: 'http://local.test', anonKey: 'anon', accessToken: 'jwt' }
    const session = '3f2b8c1e-5a47-4d0b-9e6f-0c1d2e3f4a5b'
    await recordUsageKeepalive(target, { screen: 'modal.vocal.settings', seconds: 7, visit: true, session }, fakeFetch)
    await recordUsageKeepalive(target, { screen: 'home', seconds: 7, visit: false, session: 'nope' }, fakeFetch)
    await recordUsageKeepalive(target, { screen: 'home', seconds: 7, visit: false, session: null }, fakeFetch)
    expect(bodies).toEqual([
      { p_screen: 'modal.vocal.settings', p_seconds: 7, p_visit: true, p_session: session },
      { p_screen: 'home', p_seconds: 7, p_visit: false },
      { p_screen: 'home', p_seconds: 7, p_visit: false },
    ])
  })

  it('refuses a screen that is not on the list before calling out', async () => {
    expect(isUsageScreen('vocal.song')).toBe(true)
    expect(isUsageScreen('https://example.com')).toBe(false)
    const entry = { screen: 'nope', seconds: 1, visit: false } as unknown as UsageEntry
    await expect(recordUsageKeepalive({ url: 'http://x', anonKey: 'a', accessToken: 't' }, entry, async () => {
      throw new Error('should not be called')
    })).rejects.toThrow(/Unknown usage screen/)
  })

  it('the keepalive request is the same RPC, as the user, outliving the page', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    await recordUsageKeepalive({ url: 'http://local.test/', anonKey: 'anon', accessToken: 'jwt' }, { screen: 'home', seconds: 12.4, visit: true }, fakeFetch)
    expect(seen!.url).toBe('http://local.test/rest/v1/rpc/record_usage')
    expect(seen!.init).toMatchObject({ method: 'POST', keepalive: true })
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer jwt')
    expect(JSON.parse(seen!.init.body as string)).toEqual({ p_screen: 'home', p_seconds: 12, p_visit: true })
  })
})

describe.skipIf(!schemaReady)('usage_day on the account (0030)', () => {
  let me: Awaited<ReturnType<typeof newTestUser>>
  let other: Awaited<ReturnType<typeof newTestUser>>
  let myId: string
  const today = newYorkToday()

  beforeAll(async () => {
    ;[me, other] = await Promise.all([newTestUser('usage-me'), newTestUser('usage-other')])
    myId = (await me.supabase.auth.getUser()).data.user!.id
  }, 30_000)

  const myRows = async () => {
    const { data, error } = await me.supabase.from('usage_day').select('*').order('screen')
    if (error) throw error
    return data
  }

  it('adds seconds and visits to one row per screen for today', async () => {
    await recordUsage(me.supabase, { screen: 'vocal.song', seconds: 30, visit: true })
    await recordUsage(me.supabase, { screen: 'vocal.song', seconds: 45, visit: false })
    await recordUsage(me.supabase, { screen: 'home', seconds: 0, visit: true })
    expect(await myRows()).toEqual([
      { user_id: myId, day: today, screen: 'home', seconds: 0, visits: 1 },
      { user_id: myId, day: today, screen: 'vocal.song', seconds: 75, visits: 1 },
    ])
  })

  it('clamps each call to 0–90 seconds and ignores an empty call', async () => {
    await recordUsage(me.supabase, { screen: 'guitar.tuner', seconds: 5000, visit: true })
    await recordUsage(me.supabase, { screen: 'guitar.tuner', seconds: -400, visit: false })
    const { error } = await me.supabase.rpc('record_usage', { p_screen: 'guitar.learn', p_seconds: 0, p_visit: false })
    expect(error).toBeNull()
    const rows = await myRows()
    expect(rows.find((r) => r.screen === 'guitar.tuner')).toMatchObject({ seconds: 90, visits: 1 })
    expect(rows.find((r) => r.screen === 'guitar.learn')).toBeUndefined()
  })

  it('rejects a screen that is not on the allow-list', async () => {
    const { error } = await me.supabase.rpc('record_usage', { p_screen: 'https://evil.example/?q=1', p_seconds: 10, p_visit: true })
    expect(error?.code).toBe('23514') // check_violation
    expect((await myRows()).some((r) => r.screen.startsWith('http'))).toBe(false)
  })

  it('rejects a signed-out caller', async () => {
    const { error } = await newClient().rpc('record_usage', { p_screen: 'home', p_seconds: 10, p_visit: true })
    expect(error).not.toBeNull()
    const { data } = await newClient().from('usage_day').select('*')
    expect(data ?? []).toEqual([])
  })

  it('another user can neither read nor write your rows', async () => {
    await recordUsage(other.supabase, { screen: 'social', seconds: 5, visit: true })
    const { data: seen } = await other.supabase.from('usage_day').select('user_id, screen')
    expect(seen!.every((r) => r.user_id !== myId)).toBe(true)
    expect(seen!.map((r) => r.screen)).toEqual(['social'])

    const before = await myRows()
    const insert = await other.supabase.from('usage_day').insert({ user_id: myId, day: today, screen: 'home', seconds: 99, visits: 9 })
    expect(insert.error).not.toBeNull()
    await other.supabase.from('usage_day').update({ seconds: 0 }).eq('user_id', myId)
    await other.supabase.from('usage_day').delete().eq('user_id', myId)
    expect(await myRows()).toEqual(before)
    expect((await myRows()).some((r) => r.screen === 'social')).toBe(false)
  })

  it('a session id files the same time under the session too, and dialogs are accepted', async () => {
    const session = crypto.randomUUID()
    const dayBefore = (await myRows()).find((r) => r.screen === 'vocal.song')?.seconds ?? 0
    await recordUsage(me.supabase, { screen: 'vocal.song', seconds: 40, visit: true, session })
    await recordUsage(me.supabase, { screen: 'vocal.song', seconds: 20, visit: false, session })
    await recordUsage(me.supabase, { screen: 'modal.vocal.settings', seconds: 15, visit: true, session })
    const { data, error } = await me.supabase.from('usage_session').select('*').eq('session_id', session).order('screen')
    expect(error).toBeNull()
    expect(data).toEqual([
      { user_id: myId, session_id: session, day: today, screen: 'modal.vocal.settings', seconds: 15, visits: 1 },
      { user_id: myId, session_id: session, day: today, screen: 'vocal.song', seconds: 60, visits: 1 },
    ])
    const rows = await myRows()
    expect(rows.find((r) => r.screen === 'vocal.song')!.seconds).toBe(dayBefore + 60)
    expect(rows.find((r) => r.screen === 'modal.vocal.settings')).toMatchObject({ seconds: 15, visits: 1 })
  })

  it('a call without a session id writes the daily row only (an older copy of the app)', async () => {
    const { count: before } = await me.supabase.from('usage_session').select('*', { count: 'exact', head: true })
    const { error } = await me.supabase.rpc('record_usage', { p_screen: 'guitar.exercises', p_seconds: 10, p_visit: true })
    expect(error).toBeNull()
    const { count: after } = await me.supabase.from('usage_session').select('*', { count: 'exact', head: true })
    expect(after).toBe(before)
    expect((await myRows()).find((r) => r.screen === 'guitar.exercises')).toMatchObject({ seconds: 10, visits: 1 })
  })

  it('sessions are private, cannot be written directly, and reject an unknown name', async () => {
    const session = crypto.randomUUID()
    await recordUsage(me.supabase, { screen: 'home', seconds: 5, visit: true, session })
    const { data: theirs } = await other.supabase.from('usage_session').select('user_id')
    expect((theirs ?? []).every((r) => r.user_id !== myId)).toBe(true)
    const { data: anon } = await newClient().from('usage_session').select('*')
    expect(anon ?? []).toEqual([])

    const insert = await me.supabase.from('usage_session').insert({ user_id: myId, session_id: session, day: today, screen: 'social', seconds: 9, visits: 1 })
    expect(insert.error).not.toBeNull()
    const update = await me.supabase.from('usage_session').update({ seconds: 86400 }).eq('user_id', myId).select()
    expect(update.error ?? update.data?.length === 0).toBeTruthy()

    const bad = await me.supabase.rpc('record_usage', { p_screen: 'modal.made-up', p_seconds: 5, p_visit: true, p_session: session })
    expect(bad.error?.code).toBe('23514')
  })

  it('caps a user at 50 sessions a day; the daily row is still written past the cap', async () => {
    const capped = await newTestUser('usage-cap')
    for (let i = 0; i < 52; i += 1) {
      await recordUsage(capped.supabase, { screen: 'home', seconds: 1, visit: false, session: crypto.randomUUID() })
    }
    const { data: sessions } = await capped.supabase.from('usage_session').select('session_id')
    expect(new Set(sessions!.map((r) => r.session_id)).size).toBe(50)
    const { data: day } = await capped.supabase.from('usage_day').select('seconds').eq('screen', 'home')
    expect(day).toEqual([{ seconds: 52 }])
  }, 60_000)

  it('you cannot write your own rows directly either', async () => {
    const before = await myRows()
    const insert = await me.supabase.from('usage_day').insert({ user_id: myId, day: '2026-01-01', screen: 'home', seconds: 10, visits: 1 })
    expect(insert.error).not.toBeNull()
    const update = await me.supabase.from('usage_day').update({ seconds: 86400 }).eq('user_id', myId).select()
    expect(update.error ?? update.data?.length === 0).toBeTruthy()
    const remove = await me.supabase.from('usage_day').delete().eq('user_id', myId).select()
    expect(remove.error ?? remove.data?.length === 0).toBeTruthy()
    expect(await myRows()).toEqual(before)
  })
})
