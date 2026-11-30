# Tasks

## 1. Schema (migration 0030)

- [x] 1.1 `usage_day` with primary key `(user_id, day, screen)`, screen check constraint, bounded `seconds` / `visits`, select-own RLS, no client writes.
- [x] 1.2 `record_usage(p_screen, p_seconds, p_visit)`: `auth.uid()` required, America/New_York day, 0–90 s clamp, upsert.

  Verified by: `tests/backend/usage.test.ts` against a local stack (own rows, other users, anonymous, unknown screen, clamp, no direct writes) and the allow-list parity test.

## 2. Backend and app

- [x] 2.1 `src/lib/usage.ts`: `USAGE_SCREENS`, `recordUsage`, `recordUsageKeepalive`.
- [x] 2.2 `app/src/usage/usageTracker.js`: visible / idle / screen change / flush batching / back-off / sign-out; `usageOptedOut` for DNT and GPC.
- [x] 2.3 `useUsageTracking` in App, `useUsageScreen` in Home, Social, Guitar, GuitarSong and Vocal.
- [x] 2.4 One sentence on the account card.

  Verified by: `app/tests/usageTracker.test.js`, `app/tests/usageHooks.test.jsx`.

## 3. Reporting and checks

- [x] 3.1 `docs/usage-analytics.md`: queries, size estimate, retention idea.
- [x] 3.2 Real app against a local stack: sign in, move between screens, hide the tab, read the rows; signed out writes nothing.
