-- Guide takes are unscored recordings kept in the same private recording store.
alter table public.shared_attempt
  add column rehearsal_guide text check (rehearsal_guide = 'ode-to-joy:100:v1');

-- This guide is eight bars of 4/4 at 100 BPM. Valid timing must describe
-- the full run with one fixed offset and no pause, seek, or tempo change.
create function public.song_rehearsal_timing_issue(
  guide text, instrument text, run_mode text, full_run boolean, shift smallint, timing jsonb
)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  point jsonb;
  recorded numeric;
  score numeric;
  initial_offset numeric;
  previous_recorded numeric;
  previous_score numeric;
begin
  if guide is null and instrument <> 'guitar' then return 'missing_timing'; end if;
  if guide is null and (run_mode is distinct from 'trouble' or full_run is not true or shift <> 0) then
    return 'different_run';
  end if;
  if jsonb_typeof(timing) is distinct from 'array' then return 'missing_timing'; end if;
  if jsonb_array_length(timing) not between 2 and 30000 then return 'missing_timing'; end if;

  for point in select value from jsonb_array_elements(timing) loop
    if jsonb_typeof(point) <> 'array' then return 'missing_timing'; end if;
    if jsonb_array_length(point) <> 2 or jsonb_typeof(point->0) <> 'number'
      or jsonb_typeof(point->1) <> 'number' then return 'missing_timing';
    end if;
    recorded := (point->>0)::numeric;
    score := (point->>1)::numeric;
    if initial_offset is null then
      if score not between 0 and 0.12 or recorded < score then return 'partial_run'; end if;
      initial_offset := recorded - score;
    elsif recorded <= previous_recorded or score <= previous_score
      or abs((recorded - previous_recorded) - (score - previous_score)) > 0.08
      or abs(recorded - score - initial_offset) > 0.08 then
      return 'uneven_timing';
    end if;
    if guide is not null and abs(recorded - score - initial_offset) > 0.002 then return 'uneven_timing'; end if;
    previous_recorded := recorded;
    previous_score := score;
  end loop;

  if previous_score not between 19.08 and 19.32 then return 'partial_run'; end if;
  return null;
end;
$$;

drop function public.list_song_rehearsal_takes(uuid);
create function public.list_song_rehearsal_takes(rehearsal uuid)
returns table (id uuid, instrument text, created_at timestamptz, part_name text, timing_issue text)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.instrument, a.created_at, a.part_name,
    public.song_rehearsal_timing_issue(a.rehearsal_guide, a.instrument, a.mode, a.full_run, a.guitar_shift, a.timing)
  from public.song_rehearsal r
  join public.shared_attempt a on a.user_id = auth.uid()
    and public.song_rehearsal_arrangement(a.instrument, a.song_fingerprint) = r.arrangement_key
  where r.id = rehearsal and public.can_open_song_rehearsal(rehearsal)
    and a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
  order by a.created_at desc, a.id;
$$;
revoke execute on function public.list_song_rehearsal_takes(uuid) from public, anon;
grant execute on function public.list_song_rehearsal_takes(uuid) to authenticated;

create or replace function public.add_song_rehearsal_take(rehearsal uuid, attempt uuid, label text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  issue text;
begin
  select t.timing_issue into issue from public.list_song_rehearsal_takes(rehearsal) t where t.id = attempt;
  if not found then
    raise exception 'Choose a recording of this song' using errcode = '42501';
  end if;
  if issue is not null then
    raise exception 'This recording cannot be aligned. Record a fresh take with the guide.' using errcode = '22023';
  end if;
  perform public.submit_song_rehearsal_track(rehearsal, attempt, label);
end;
$$;
