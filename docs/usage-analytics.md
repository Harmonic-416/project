# Usage analytics

How long signed-in people stay in Harmonic and which screens they use, kept small on purpose.
Change: `openspec/changes/add-usage-analytics/`. Migration: `supabase/migrations/0030_usage_day.sql`.

## What is recorded, and what is not

One row per **user per day per screen** in `public.usage_day`:

| column | type | meaning |
|---|---|---|
| `user_id` | uuid | the signed-in account (deleted with it) |
| `day` | date | calendar day in **America/New_York**, from the server clock |
| `screen` | text | one of 16 fixed names (below); anything else is rejected by a check constraint |
| `seconds` | integer | active seconds on that screen that day (0 – 86,400) |
| `visits` | integer | times the screen was opened that day (0 – 10,000) |

Primary key `(user_id, day, screen)`. No event log, no timestamps finer than a day, no IP address, user agent,
URL, song, or free text.

**What counts as active time:** signed in, the tab visible, and the person touched the page (pointer, key,
wheel, touch or scroll) within the last two minutes. A tab left open overnight adds at most two minutes after the
last touch. **Not recorded at all:** signed-out visitors, and browsers that send Do Not Track or Global Privacy
Control. The account page says this in one sentence.

**How it is written:** the app keeps the time in memory and calls `record_usage(p_screen, p_seconds, p_visit)` about
once a minute, when the screen changes, and when the tab is hidden or closed (`fetch` with `keepalive`). The
function uses `auth.uid()` (a signed-out call fails), clamps each call to 0–90 seconds and adds to today's row.
Clients have no insert, update or delete rights; a user can read only their own rows. Losing the last few seconds
before a tab closes, or time spent offline beyond 90 seconds per screen, is accepted.

**Known undercount:** playing or singing along hands-free for more than two minutes without touching the screen
counts only the first two minutes of that stretch (the idle rule cannot tell practising from an abandoned tab).
Practice runs are still recorded in full in `practice_session` / `shared_attempt`.

### Screens

`home`, `social`,
`guitar.songs` (library, search, transcribe), `guitar.song` (a song open), `guitar.sessions`, `guitar.shared`
(a shared attempt), `guitar.learn`, `guitar.exercises`, `guitar.tuner`,
`vocal.songs` (library, search), `vocal.song` (a song open, also from Learn), `vocal.sessions`, `vocal.sections`
(practice-section library), `vocal.shared`, `vocal.learn`, `vocal.compose`.

The list lives in `USAGE_SCREENS` (`src/lib/usage.ts`) and in the check constraint in 0030;
`tests/backend/usage.test.ts` fails if they differ. Adding a screen means a new migration that replaces
`usage_day_screen_check`, plus the name in `USAGE_SCREENS` and `app/src/usage/usageScreens.js`.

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

### How big the table is

```sql
select count(*) as rows, pg_size_pretty(pg_total_relation_size('public.usage_day')) as on_disk
from public.usage_day;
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
