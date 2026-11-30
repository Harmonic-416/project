## Why

`usage_day` (add-usage-analytics) shows whether people come back and which screens they use. It cannot show what
one sitting looks like (a day's row adds five short visits and one long one into the same number), it counts time
in a pop-up dialog as the screen underneath, and it undercounts the thing the app is for: singing or playing
along hands-free stops being counted two minutes after the last touch.

## What Changes

- **Per session.** A second aggregate table, `usage_session` (user, session, day, screen, seconds, visits). A
  session is one sitting; the app starts a new one after 30 minutes with nothing counted, and a reload or second
  tab inside that gap carries on the same one. The id is a random UUID made in the browser. Still no event log, no
  timestamp finer than a day, no IP, user agent, URL or free text. At most 50 sessions per user per day.
- **Per dialog.** The eight pop-up dialogs report themselves under `modal.*` names. While one is open its time is
  the dialog's instead of the screen's, so the rows still add up to the time spent.
- **Hands-free time.** While something is playing or listening, the "no touch for two minutes" rule becomes
  thirty minutes. The signal is the existing `useOnboardingBusy`.
- `record_usage` gains a fourth argument, the session id, and writes both tables in one call. A copy of the app
  from before this change still works and writes the daily row only.
- The account page sentence now says "each screen and pop-up, per day and per sitting".
- `docs/usage-analytics.md`: the new columns, three new reporting queries and a size estimate.

## Capabilities

### Modified Capabilities

- `progress-tracking`: usage analytics per session and per dialog; hands-free time counted.

## Impact

Migration 0031 (replaces the screen check on `usage_day`, adds `usage_session`, replaces `record_usage`),
`src/lib/usage.ts`, `app/src/usage/`, one line in `useOnboardingBusy`, one hook line in each of the eight
dialogs, the account card. No change to practice, scoring or audio. `usage_day` numbers from before and after the
deploy are not strictly comparable: the song screens gain the hands-free time they were missing, and lose the
time spent in their dialogs.
