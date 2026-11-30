# Usage analytics

How long signed-in people stay in Harmonic, which screens and pop-up dialogs they use, and what one sitting
looks like, kept small on purpose.
Changes: `openspec/changes/add-usage-analytics/` (per day) and `openspec/changes/add-usage-sessions/` (per
session, dialogs, hands-free time). Migrations: `supabase/migrations/0030_usage_day.sql`,
`0031_usage_session.sql`.

## What is recorded, and what is not

One row per **user per day per screen** in `public.usage_day`:

| column | type | meaning |
|---|---|---|
| `user_id` | uuid | the signed-in account (deleted with it) |
| `day` | date | calendar day in **America/New_York**, from the server clock |
| `screen` | text | one of 24 fixed names, 16 screens and 8 dialogs (below); anything else is rejected by a check constraint |
| `seconds` | integer | active seconds on that screen that day (0 – 86,400) |
| `visits` | integer | times the screen was opened that day (0 – 10,000) |

Primary key `(user_id, day, screen)`. No event log, no timestamps finer than a day, no IP address, user agent,
URL, song, or free text.

And one row per **user per session per screen** in `public.usage_session`, with the same `screen`, `seconds` and
`visits` columns plus:

| column | type | meaning |
|---|---|---|
| `session_id` | uuid | one sitting. A random id made in the browser; it names nothing else |
| `day` | date | the day the session **began** (same on every row of the session) |

Primary key `(user_id, session_id, screen)`. A **session** is one sitting: the app starts a new one when
counting resumes after 30 minutes with nothing counted. A reload or a second tab inside those 30 minutes carries
on the same session (the id and the time it was last used are kept in `localStorage` under
`harmonic:usage-session`). Coming back after the gap counts as a visit to the screen that is open. There is no
start or end time: a session's length is the sum of its seconds. Every call writes the same seconds to both
tables, so the two always agree.

**Dialogs:** while a pop-up dialog is open its time is credited to the dialog **instead of** the screen under it,
so a day's rows (or a session's) add up to the time spent, and each opening is one visit.

**What counts as active time:** signed in, the tab visible, and the person touched the page (pointer, key,
wheel, touch or scroll) within the last two minutes. A tab left open overnight adds at most two minutes after the
last touch. **While something is playing or listening** (a song, a drill, a warm-up, the tuner, a recording) the
two minutes become thirty, because singing or playing along is hands-free; a song left looping adds at most
thirty minutes after the last touch. The signal is the one the app already has for "practising right now"
(`useOnboardingBusy`). **Not recorded at all:** signed-out visitors, and browsers that send Do Not Track or Global Privacy
Control. The account page says this in one sentence.

**How it is written:** the app keeps the time in memory and calls
`record_usage(p_screen, p_seconds, p_visit, p_session)` about once a minute, when the screen changes or a dialog
opens or closes, and when the tab is hidden or closed (`fetch` with `keepalive`). The function uses `auth.uid()`
(a signed-out call fails), clamps each call to 0–90 seconds and adds to today's row and the session's row. A user
gets at most 50 sessions a day; past that only the daily row is written. A copy of the app from before 0031 calls
it without `p_session` and writes the daily row only.
Clients have no insert, update or delete rights; a user can read only their own rows. Losing the last few seconds
before a tab closes, or time spent offline beyond 90 seconds per screen, is accepted.

**Before 0031** (up to its deploy date) hands-free playing counted only its first two minutes and dialog time
was counted as the screen underneath, so `usage_day` totals from before and after are not strictly comparable:
expect the song screens to gain time. Practice runs are recorded in full in `practice_session` /
`shared_attempt` either way.

### Screens

`home`, `social`,
`guitar.songs` (library, search, transcribe), `guitar.song` (a song open), `guitar.sessions`, `guitar.shared`
(a shared attempt), `guitar.learn`, `guitar.exercises`, `guitar.tuner`,
`vocal.songs` (library, search), `vocal.song` (a song open, also from Learn), `vocal.sessions`, `vocal.sections`
(practice-section library), `vocal.shared`, `vocal.learn`, `vocal.compose`.

### Dialogs

`modal.welcome` (first-run welcome), `modal.mic` (the microphone primer),
`modal.guitar.chords` (Learn: the chord collection), `modal.guitar.string-check` (Learn: check a chord string by
string), `modal.guitar.unlock` (Learn: confirm unlocking every lesson), `modal.guitar.section` (a song: pick a
section), `modal.guitar.passage` (a song: save a passage), `modal.vocal.settings` (a song: song settings).

These are all the pop-up dialogs the app has today. A dialog reports itself with one line: `useUsageModal(name,
open)` for one drawn by React state, `useUsageDialog(ref, name)` for a native `<dialog>` opened with
`showModal()`.

The lists live in `USAGE_SCREENS` and `USAGE_MODALS` (`src/lib/usage.ts`, together `USAGE_NAMES`) and in the two
check constraints in 0031; `tests/backend/usage.test.ts` fails if they differ, and `app/tests/usageTracker.test.js`
fails if a dialog name used in the app is not listed (or a listed one is used nowhere). Adding a name means a new
migration that replaces `usage_day_screen_check` and `usage_session_screen_check`, plus the name in
`src/lib/usage.ts` and, for a screen, `app/src/usage/usageScreens.js`.

## Queries

Run these in the Supabase SQL editor (it runs as `postgres`, so RLS does not hide other users). Each one is
standalone and leaves out the test accounts the backend tests create (`%@harmonic-tests.example.com`). A user
counts as **active** on a day when they have any row for it, i.e. they opened at least one screen while signed in.

### Active users per day (last 30 days)

```sql
with real_usage as (
  select u.* from public.usage_day u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
)
select day,
       count(distinct user_id)          as active_users,
       round(sum(seconds) / 60.0)       as total_minutes
from real_usage
where day > (now() at time zone 'America/New_York')::date - 30
group by day
order by day desc;
```

### Active users per week

```sql
with real_usage as (
  select u.* from public.usage_day u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
)
select date_trunc('week', day)::date   as week_starting,   -- Monday
       count(distinct user_id)         as active_users,
       count(distinct (user_id, day))  as user_days
from real_usage
group by 1
order by 1 desc;
```

### Minutes per user per week: total and median

```sql
with real_usage as (
  select u.* from public.usage_day u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
),
per_user as (
  select date_trunc('week', day)::date as week_starting, user_id, sum(seconds) / 60.0 as minutes
  from real_usage
  group by 1, 2
)
select week_starting,
       count(*)                                                             as active_users,
       round(sum(minutes))                                                  as total_minutes,
       round((percentile_cont(0.5) within group (order by minutes))::numeric, 1) as median_minutes_per_user,
       round(max(minutes), 1)                                               as most_minutes_one_user
from per_user
group by week_starting
order by week_starting desc;
```

### Time per screen (last 28 days)

```sql
with real_usage as (
  select u.* from public.usage_day u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
)
select screen,
       count(distinct user_id)                                         as users,
       sum(visits)                                                     as visits,
       round(sum(seconds) / 60.0)                                      as total_minutes,
       round(sum(seconds) / 60.0 / nullif(count(distinct user_id), 0), 1) as minutes_per_user
from real_usage
where day > (now() at time zone 'America/New_York')::date - 28
group by screen
order by total_minutes desc;
```

For the instrument split, group by `split_part(screen, '.', 1)` instead of `screen` (home / social / guitar /
vocal).

### Returning users: active on at least two distinct days in a window

Change the two dates to the window you care about (for example the two weeks after a class demo).

```sql
with real_usage as (
  select u.* from public.usage_day u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
),
per_user as (
  select user_id, count(distinct day) as days_active, round(sum(seconds) / 60.0) as minutes
  from real_usage
  where day between date '2026-12-01' and date '2026-12-14'
  group by user_id
)
select count(*)                                              as active_users,
       count(*) filter (where days_active >= 2)              as returning_users,
       round(100.0 * count(*) filter (where days_active >= 2) / nullif(count(*), 0), 1) as returning_pct,
       round((percentile_cont(0.5) within group (order by days_active))::numeric, 1)    as median_days_active
from per_user;
```

### Sessions: how many, how long (last 28 days)

```sql
with real_usage as (
  select u.* from public.usage_session u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
    and u.day >= current_date - 28
),
sessions as (
  select user_id, session_id, min(day) as day, sum(seconds) as seconds, count(*) as names_used
  from real_usage group by user_id, session_id
)
select count(*) as sessions,
       count(distinct user_id) as users,
       round(count(*)::numeric / nullif(count(distinct user_id), 0), 1) as sessions_per_user,
       round(avg(seconds) / 60.0, 1) as mean_minutes,
       round((percentile_cont(0.5) within group (order by seconds) / 60.0)::numeric, 1) as median_minutes,
       round((percentile_cont(0.9) within group (order by seconds) / 60.0)::numeric, 1) as p90_minutes,
       round(100.0 * count(*) filter (where seconds < 60) / nullif(count(*), 0), 0) as pct_under_a_minute,
       round(avg(names_used), 1) as mean_screens_per_session
from sessions;
```

### What a session is made of (last 28 days)

Share of sessions that touch each screen or dialog, and the time in it when they do.

```sql
with real_usage as (
  select u.* from public.usage_session u join auth.users a on a.id = u.user_id
  where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
    and u.day >= current_date - 28
),
total as (select count(distinct (user_id, session_id)) as n from real_usage)
select screen,
       count(*) as sessions,
       round(100.0 * count(*) / nullif((select n from total), 0), 0) as pct_of_sessions,
       round((percentile_cont(0.5) within group (order by seconds) / 60.0)::numeric, 1) as median_minutes,
       round(sum(seconds) / 3600.0, 1) as hours,
       sum(visits) as visits
from real_usage
group by screen
order by sessions desc;
```

### Time per dialog (last 28 days)

Seconds per opening is the number to read: a dialog people sit in for a long time each time they open it is one
they are stuck in or reading.

```sql
select u.screen as dialog,
       sum(u.visits) as openings,
       count(distinct u.user_id) as users,
       round(sum(u.seconds)::numeric / nullif(sum(u.visits), 0), 1) as seconds_per_opening,
       round(sum(u.seconds) / 60.0, 1) as minutes
from public.usage_day u join auth.users a on a.id = u.user_id
where coalesce(a.email, '') not like '%@harmonic-tests.example.com'
  and u.day >= current_date - 28
  and u.screen like 'modal.%'
group by u.screen
order by minutes desc;
```

### How big the tables are

```sql
select 'usage_day' as "table", count(*) as rows, pg_size_pretty(pg_total_relation_size('public.usage_day')) as on_disk
from public.usage_day
union all
select 'usage_session', count(*), pg_size_pretty(pg_total_relation_size('public.usage_session'))
from public.usage_session;
```

## Size

Measured on a local Postgres 17 with 240,000 synthetic rows (same table definition, `fillfactor = 70`):
a row is about 65 bytes as a tuple; on disk it is **about 175 bytes per row including the primary-key index** and the
free space left for in-place (HOT) updates.

Rows per month = active users × days each is active × screens each opens that day.

| users | realistic (8 active days, 5 screens) | ceiling (every day, all 16 screens) |
|---|---|---|
| 50 | 2,000 rows ≈ 0.35 MB | 24,000 rows ≈ 4.2 MB |
| 500 | 20,000 rows ≈ 3.5 MB | 240,000 rows ≈ 42 MB |

The ceiling is the hard bound the primary key gives; nobody uses every screen every day. Against the free plan's
500 MB database, 500 users for a year at the realistic rate is about 42 MB. Write load is one small upsert per active
user per minute at most.

**`usage_session`** has not been measured. Its row is 16 bytes wider (the session id) and it has a second index
on `(user_id, day)`, so allow **about 250 bytes per row** until someone measures it. Rows per month = active users
× sessions each has × names each session touches. At the realistic rate above with 1.5 sessions per active day
and 5 names per session, 500 users make about 30,000 rows a month, roughly 7.5 MB, or 90 MB a year. The hard
bound is 50 sessions per user per day × 24 names. This table grows faster than `usage_day`, so it is the one to
watch against the free plan's 500 MB, and the first to roll up or trim (sessions older than N months can simply
be deleted; `usage_day` keeps the totals).

### Retention (described, not built)

If the table ever matters for size, keep daily rows for N months (say 6) and roll older ones into a monthly table:

```sql
-- usage_month (user_id, month date, screen, seconds integer, visits integer, days_active smallint,
--              primary key (user_id, month, screen)), same RLS as usage_day.
-- Monthly, from pg_cron or by hand:
insert into public.usage_month (user_id, month, screen, seconds, visits, days_active)
select user_id, date_trunc('month', day)::date, screen, sum(seconds), sum(visits), count(distinct day)
from public.usage_day
where day < date_trunc('month', now() - interval '6 months')
group by 1, 2, 3
on conflict (user_id, month, screen) do update
  set seconds = excluded.seconds, visits = excluded.visits, days_active = excluded.days_active;
delete from public.usage_day where day < date_trunc('month', now() - interval '6 months');
```

That cuts old data by roughly the number of active days per month (about 8×) and keeps per-screen totals and
"days active" per month, but drops which exact days, so the returning-users query only works at month granularity
for rolled-up months.
