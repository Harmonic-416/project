import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * First-party usage analytics (migrations 0030 and 0031, changes:
 * add-usage-analytics, add-usage-sessions): seconds and visits per signed-in
 * user, per screen or dialog, kept two ways. `usage_day` has one row per day;
 * `usage_session` has one row per session (one sitting). The app adds to both
 * through the `record_usage` RPC; it never inserts or updates rows itself.
 * The timer that decides what counts (visible, recently touched or playing,
 * signed in, no Do Not Track) and when a session ends is
 * app/src/usage/usageTracker.js; the reporting queries are in
 * docs/usage-analytics.md.
 */

/**
 * Every screen the app reports, coarse and named after the app's own
 * structure: the four tabs, and inside Guitar and Vocal their sections and the
 * main views of Songs. With USAGE_MODALS this is the allow-list (USAGE_NAMES).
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

/**
 * The pop-up dialogs, reported like screens. While one is open its time is
 * credited to it instead of the screen underneath.
 */
export const USAGE_MODALS = [
  'modal.welcome', // the first-run welcome
  'modal.mic', // the microphone primer
  'modal.guitar.chords', // Learn: the chord collection
  'modal.guitar.string-check', // Learn: check a chord string by string
  'modal.guitar.unlock', // Learn: confirm opening a locked lesson
  'modal.guitar.section', // a song: pick a section to practise
  'modal.guitar.passage', // a song: name and save a passage
  'modal.vocal.settings', // a song: song settings
] as const

/**
 * Every name the app may report. The `usage_day_screen_check` and
 * `usage_session_screen_check` constraints in
 * supabase/migrations/0031_usage_session.sql must name exactly these
 * (tests/backend/usage.test.ts compares them).
 */
export const USAGE_NAMES = [...USAGE_SCREENS, ...USAGE_MODALS] as const

export type UsageScreen = (typeof USAGE_NAMES)[number]

/** The server clamps each call to this many seconds (record_usage). */
export const USAGE_MAX_SECONDS_PER_CALL = 90

export interface UsageEntry {
  screen: UsageScreen
  /** Whole seconds of active time since the last call for this screen. */
  seconds: number
  /** True once per time the screen was opened. */
  visit: boolean
  /**
   * The sitting this time belongs to: a random UUID from the browser. Without
   * one only the daily row is written.
   */
  session?: string | null
}

export function isUsageScreen(value: unknown): value is UsageScreen {
  return typeof value === 'string' && (USAGE_NAMES as readonly string[]).includes(value)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function args({ screen, seconds, visit, session }: UsageEntry) {
  if (!isUsageScreen(screen)) throw new Error(`Unknown usage screen: ${String(screen)}`)
  const base = { p_screen: screen, p_seconds: Math.round(seconds), p_visit: visit }
  // A malformed id would fail the whole call; drop it and keep the daily row.
  return typeof session === 'string' && UUID.test(session) ? { ...base, p_session: session } : base
}

/** Add one screen's time to today's row (and the session's) for the signed-in user. Throws on any error. */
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
