-- First-party usage analytics (change: add-usage-analytics).
--
-- How long signed-in people spend on each screen, per day, and how often they
-- open it: one aggregate row per user per day per screen, never an event log.
-- Growth is bounded by users × days × screens (16 today), and a row holds no
-- IP, user agent, URL or free text. The app counts only while someone is
-- signed in, the tab is visible and they have touched it in the last two
-- minutes, and records nothing when the browser sends Do Not Track or Global
-- Privacy Control (app/src/usage/).
--
-- Clients write only through record_usage(); there are no insert, update or
-- delete policies. A user can read their own rows (for a future "your
-- practice time" view) and nothing else. Reporting queries, run with the
-- service role or from the SQL editor, are in docs/usage-analytics.md.
--
-- `day` is the calendar day in America/New_York, taken from the server clock:
-- the client cannot choose it, and evening use on the US east coast is not
-- split across two UTC days (which would inflate "came back on another day").

create table public.usage_day (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  -- The allow-list. It must match USAGE_SCREENS in src/lib/usage.ts
  -- (tests/backend/usage.test.ts compares them). Adding a screen is a new
  -- migration that replaces this constraint.
  screen text not null constraint usage_day_screen_check check (screen in (
    'home',
    'social',
    'guitar.songs',
    'guitar.song',
    'guitar.sessions',
    'guitar.shared',
    'guitar.learn',
    'guitar.exercises',
    'guitar.tuner',
    'vocal.songs',
    'vocal.song',
    'vocal.sessions',
    'vocal.sections',
    'vocal.shared',
    'vocal.learn',
    'vocal.compose'
  )),
  seconds integer not null default 0 check (seconds between 0 and 86400),
  visits integer not null default 0 check (visits between 0 and 10000),
  primary key (user_id, day, screen)
)
-- Each flush updates today's row in place. Leaving room on the page lets
-- Postgres do that as a HOT update (no new index entry), so a day of
-- once-a-minute updates does not bloat the primary key.
with (fillfactor = 70);

alter table public.usage_day enable row level security;

create policy "usage_day_select_own" on public.usage_day
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.usage_day from anon, authenticated;
grant select on public.usage_day to authenticated;

-- Add the caller's time on one screen to today's row. p_seconds is clamped to
-- 0..90 (the app flushes about once a minute), the day total to 24 hours and
-- the visit count to 10,000, so a misbehaving client can only inflate its own
-- numbers, and only so far. An unknown screen fails the check constraint.
create function public.record_usage(p_screen text, p_seconds integer, p_visit boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  secs integer := least(greatest(coalesce(p_seconds, 0), 0), 90);
  hit integer := case when coalesce(p_visit, false) then 1 else 0 end;
begin
  if me is null then
    raise exception 'record_usage needs a signed-in user' using errcode = '42501';
  end if;
  if secs = 0 and hit = 0 then
    return;
  end if;
  insert into public.usage_day as u (user_id, day, screen, seconds, visits)
  values (me, (now() at time zone 'America/New_York')::date, p_screen, secs, hit)
  on conflict (user_id, day, screen) do update
    set seconds = least(u.seconds + excluded.seconds, 86400),
        visits = least(u.visits + excluded.visits, 10000);
end;
$$;

revoke all on function public.record_usage(text, integer, boolean) from public, anon;
grant execute on function public.record_usage(text, integer, boolean) to authenticated;
