import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  USAGE_SCREENS,
  isUsageScreen,
  recordUsage,
  recordUsageKeepalive,
  type UsageEntry,
} from '../../src/lib/usage'
import { hasSupabaseEnv, newClient, newTestUser } from '../helpers'

// Usage analytics (migration 0030): one row per user per day per screen,
// written only through record_usage. Needs a project with 0030 applied
// (locally: the Supabase CLI stack).
const MIGRATION = new URL('../../supabase/migrations/0030_usage_day.sql', import.meta.url)

async function schemaApplied(): Promise<boolean> {
  if (!hasSupabaseEnv) return false
  // Signed out the table is not even readable (42501), which still means it exists.
  const { error } = await newClient().from('usage_day').select('screen').limit(1)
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
    const check = sql.match(/usage_day_screen_check check \(screen in \(([^)]*)\)\)/)
    expect(check, 'usage_day_screen_check not found in 0030').not.toBeNull()
    const allowed = [...check![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect([...allowed].sort()).toEqual([...USAGE_SCREENS].sort())
    expect(new Set(USAGE_SCREENS).size).toBe(USAGE_SCREENS.length)
    expect(USAGE_SCREENS.length).toBeLessThanOrEqual(20)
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
