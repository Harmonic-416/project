## Why

The M6 question is whether people come back and use Harmonic. The database can only show practice sessions for
signed-in users; there is no time-on-site or per-screen data at all.

## What Changes

- One aggregate table, `usage_day` (user, day, screen, seconds, visits), written only through the `record_usage`
  RPC. No event log, no IP, user agent, URL or free text. Users can read only their own rows.
- A small client timer that counts time while signed in, the tab is visible and the page was touched in the last
  two minutes, and sends it about once a minute and on screen change, hide and unload. Signed-out visitors and
  browsers sending Do Not Track / Global Privacy Control are not recorded.
- One sentence on the account page saying what is recorded.
- `docs/usage-analytics.md`: the reporting queries, the size estimate and a retention idea. No dashboard.

## Capabilities

### Modified Capabilities

- `progress-tracking`: usage analytics per signed-in user.

## Impact

Migration 0030, `src/lib/usage.ts`, `app/src/usage/`, one hook call per tab (Home, Social, Guitar, Guitar Songs,
Vocal) and in `App.jsx`, the account card. No change to practice, scoring or audio.
