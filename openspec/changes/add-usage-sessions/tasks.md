# Tasks

## 1. Schema (migration 0031)

- [x] 1.1 Allow-list of 24 names (16 screens, 8 dialogs) on `usage_day` and on the new `usage_session`.
- [x] 1.2 `usage_session` with primary key `(user_id, session_id, screen)`, an index on `(user_id, day)`, bounded `seconds` / `visits`, select-own RLS, no client writes.
- [x] 1.3 `record_usage(p_screen, p_seconds, p_visit, p_session)` replaces the three-argument function: writes the daily row, then the session row when an id is given; the session keeps the day it began; 50 sessions per user per day.

  Verified by: `tests/backend/usage.test.ts` (both constraints match `USAGE_NAMES`; and, against a local stack, session rows, a call without a session, privacy, no direct writes, unknown name, the 50-session cap).

## 2. Client

- [x] 2.1 Tracker: time goes to the dialog on top, else the screen; each opening of a dialog is a visit.
- [x] 2.2 Tracker: `hold()` stretches the idle allowance from 2 to 30 minutes while something plays or listens.
- [x] 2.3 Tracker: session id, new after a 30-minute gap, shared through `localStorage` across reloads and tabs, never across accounts; pending time is kept per session.
- [x] 2.4 Hooks `useUsageModal`, `useUsageDialog`, `useUsageHold`; `useOnboardingBusy` calls `useUsageHold`; the eight dialogs report themselves.

  Verified by: `app/tests/usageTracker.test.js`, `app/tests/usageHooks.test.jsx` (including: every `modal.*` name in the app is on the list and every listed one is used).

## 3. Words

- [x] 3.1 Account page sentence.
- [x] 3.2 `docs/usage-analytics.md`: columns, dialogs, queries, size.

## 4. Not done here

- [ ] 4.1 Measure `usage_session`'s size on disk (the doc's 250 bytes per row is an allowance, not a measurement).
- [ ] 4.2 Check the numbers in the browser against a stopwatch after deploy: one song sung hands-free, one dialog opened for a known time.
