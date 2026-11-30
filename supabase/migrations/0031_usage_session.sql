-- Usage analytics, second step (change: add-usage-sessions).
--
-- 0030 answers "do people come back, and which screens do they use" with one
-- row per user per day per screen. Two questions it cannot answer:
--
--   1. How long is one sitting, and what happens inside it? A day's row adds
--      five short visits and one long one into the same number.
--   2. How long do people spend in the pop-up dialogs (song settings, the
--      chord collection, the section picker...)? They were counted as the
--      screen underneath.
--
-- So this migration
--   - lets the dialogs be reported under their own names (`modal.*`), in both
--     tables. Time in a dialog is credited to the dialog INSTEAD of the screen
--     under it, so a day's or a session's rows still add up to the time spent;
--   - adds `usage_session`: one row per user per session per screen. A session
--     is one sitting: the app starts a new one after 30 minutes with no
--     counted activity (app/src/usage/usageTracker.js). The id is a random
--     UUID made in the browser that names nothing else;
--   - replaces record_usage() with a version that takes the session id and
--     writes both tables in one call.
--
-- Still an aggregate, never an event log: no timestamps finer than a day, no
-- IP, user agent, URL or free text. Growth is bounded by users × sessions ×
-- names, with at most 50 sessions per user per day (below).

-- The allow-list, now screens and dialogs. It must match USAGE_NAMES in
-- src/lib/usage.ts (tests/backend/usage.test.ts compares them). Adding a name
-- is a new migration that replaces BOTH constraints.
alter table public.usage_day drop constraint usage_day_screen_check;
alter table public.usage_day add constraint usage_day_screen_check check (screen in (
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
  'vocal.compose',
  'modal.welcome',
  'modal.mic',
  'modal.guitar.chords',
  'modal.guitar.string-check',
  'modal.guitar.unlock',
  'modal.guitar.section',
  'modal.guitar.passage',
  'modal.vocal.settings'
));

create table public.usage_session (
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Made in the browser (crypto.randomUUID); it identifies one sitting and
  -- nothing else.
  session_id uuid not null,
  -- The day the session began (America/New_York, server clock), the same on
  -- every row of the session, so a sitting that runs past midnight stays whole.
  day date not null,
  screen text not null constraint usage_session_screen_check check (screen in (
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
    'vocal.compose',
    'modal.welcome',
    'modal.mic',
    'modal.guitar.chords',
    'modal.guitar.string-check',
    'modal.guitar.unlock',
    'modal.guitar.section',
    'modal.guitar.passage',
    'modal.vocal.settings'
  )),
  seconds integer not null default 0 check (seconds between 0 and 86400),
  visits integer not null default 0 check (visits between 0 and 10000),
  primary key (user_id, session_id, screen)
)
with (fillfactor = 70);

-- "This user's sessions on this day": the per-day cap below, and reporting.
create index usage_session_user_day_idx on public.usage_session (user_id, day);

alter table public.usage_session enable row level security;

create policy "usage_session_select_own" on public.usage_session
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.usage_session from anon, authenticated;
grant select on public.usage_session to authenticated;

-- One function, four arguments, replaces the three-argument one. (Keeping
-- both would make a three-argument call ambiguous.) A copy of the app from
-- before this migration still calls it with three named arguments; that
-- resolves here with p_session null and writes the daily row only.
drop function public.record_usage(text, integer, boolean);

-- Add the caller's time on one screen or dialog to today's row and, when a
-- session id is given, to that session's row. p_seconds is clamped to 0..90
-- (the app flushes about once a minute), each total to 24 hours and each
-- visit count to 10,000. A user gets at most 50 sessions a day: past that the
-- daily row is still written and the session row is skipped, so a misbehaving
-- client can only inflate its own numbers, and only so far. An unknown name
-- fails the check constraint.
create function public.record_usage(
  p_screen text,
  p_seconds integer,
  p_visit boolean default false,
  p_session uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  secs integer := least(greatest(coalesce(p_seconds, 0), 0), 90);
  hit integer := case when coalesce(p_visit, false) then 1 else 0 end;
  today date := (now() at time zone 'America/New_York')::date;
  began date;
begin
  if me is null then
    raise exception 'record_usage needs a signed-in user' using errcode = '42501';
  end if;
  if secs = 0 and hit = 0 then
    return;
  end if;

  insert into public.usage_day as u (user_id, day, screen, seconds, visits)
  values (me, today, p_screen, secs, hit)
  on conflict (user_id, day, screen) do update
    set seconds = least(u.seconds + excluded.seconds, 86400),
        visits = least(u.visits + excluded.visits, 10000);

  if p_session is null then
    return;
  end if;

  select s.day into began
  from public.usage_session s
  where s.user_id = me and s.session_id = p_session
  limit 1;

  if began is null then
    if (select count(distinct s.session_id)
        from public.usage_session s
        where s.user_id = me and s.day = today) >= 50 then
      return;
    end if;
    began := today;
  end if;

  insert into public.usage_session as s (user_id, session_id, day, screen, seconds, visits)
  values (me, p_session, began, p_screen, secs, hit)
  on conflict (user_id, session_id, screen) do update
    set seconds = least(s.seconds + excluded.seconds, 86400),
        visits = least(s.visits + excluded.visits, 10000);
end;
$$;

revoke all on function public.record_usage(text, integer, boolean, uuid) from public, anon;
grant execute on function public.record_usage(text, integer, boolean, uuid) to authenticated;

-- An older copy of the app calls this with three arguments; make sure the API
-- layer sees the new signature straight away.
notify pgrst, 'reload schema';
