import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * First-party usage analytics (migration 0030, change: add-usage-analytics):
 * seconds and visits per signed-in user, per day, per screen, in one
 * aggregate table (`usage_day`). The app adds to today's row through the
 * `record_usage` RPC; it never inserts or updates rows itself. The timer that
 * decides what counts (visible, recently touched, signed in, no Do Not Track)
 * is app/src/usage/usageTracker.js; the reporting queries are in
 * docs/usage-analytics.md.
 */

/**
 * Every screen the app reports, coarse and named after the app's own
 * structure: the four tabs, and inside Guitar and Vocal their sections and the
 * main views of Songs. This is the allow-list: the `usage_day_screen_check`
 * constraint in supabase/migrations/0030_usage_day.sql must name exactly these
 * (tests/backend/usage.test.ts compares them).
 */
export const USAGE_SCREENS = [
  'home',
  'social',
  'guitar.songs', // the song library, search and transcribe
  'guitar.song', // a song open to play along
  'guitar.sessions', // practice sessions
  'guitar.shared', // a shared attempt
  'guitar.learn',
  'guitar.exercises',
  'guitar.tuner',
  'vocal.songs', // the song library and search
  'vocal.song', // a song open to sing (also one opened from Learn)
  'vocal.sessions',
  'vocal.sections', // the practice-section library
  'vocal.shared',
  'vocal.learn',
  'vocal.compose',
] as const

export type UsageScreen = (typeof USAGE_SCREENS)[number]

/** The server clamps each call to this many seconds (record_usage). */
export const USAGE_MAX_SECONDS_PER_CALL = 90

export interface UsageEntry {
  screen: UsageScreen
  /** Whole seconds of active time since the last call for this screen. */
  seconds: number
  /** True once per time the screen was opened. */
  visit: boolean
}

export function isUsageScreen(value: unknown): value is UsageScreen {
  return typeof value === 'string' && (USAGE_SCREENS as readonly string[]).includes(value)
}

function args({ screen, seconds, visit }: UsageEntry) {
  if (!isUsageScreen(screen)) throw new Error(`Unknown usage screen: ${String(screen)}`)
  return { p_screen: screen, p_seconds: Math.round(seconds), p_visit: visit }
}

/** Add one screen's time to today's row for the signed-in user. Throws on any error. */
export async function recordUsage(client: SupabaseClient, entry: UsageEntry): Promise<void> {
  const { error } = await client.rpc('record_usage', args(entry))
  if (error) throw error
}

export interface KeepaliveTarget {
  /** The project URL (VITE_SUPABASE_URL). */
  url: string
  anonKey: string
  /** The signed-in user's current access token. */
  accessToken: string
}

/**
 * The same call as a plain `fetch` with `keepalive`, for when the page is
 * being hidden or unloaded: the browser finishes the request after the page
 * is gone, which a supabase-js call (async session lookup first) cannot
 * promise. Throws on a non-2xx response.
 */
export async function recordUsageKeepalive(
  { url, anonKey, accessToken }: KeepaliveTarget,
  entry: UsageEntry,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl(`${url.replace(/\/$/, '')}/rest/v1/rpc/record_usage`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args(entry)),
  })
  if (!response.ok) throw new Error(`record_usage failed: ${response.status}`)
}
