-- Start a rehearsal from a received take. Catalog IDs, exact score files, and
-- curated score links establish identity without sending private library data.
alter table public.song_rehearsal
  add column song_title text,
  add column arrangement_duration double precision not null default 19.2,
  add column received_attempt_id uuid references public.shared_attempt(id) on delete set null,
  add column preferred_attempt_id uuid references public.shared_attempt(id) on delete set null,
  add column uses_recording_guide boolean not null default false;
create unique index song_rehearsal_received_once
  on public.song_rehearsal(creator_id, received_attempt_id) where received_attempt_id is not null;
alter table public.shared_attempt drop constraint shared_attempt_rehearsal_guide_check;
alter table public.shared_attempt add constraint shared_attempt_rehearsal_guide_check
  check (rehearsal_guide in ('ode-to-joy:100:v1', 'shared-take:v1'));

create function public.rehearsal_song_key(song uuid, instrument text, fingerprint text)
returns text language sql immutable set search_path = ''
as $$
  select coalesce(case when song in (
      '00000000-0000-4000-8000-000000000001'::uuid,
      '00000000-0000-4000-8000-000000000011'::uuid
    ) then 'ode-to-joy' end,
    public.song_rehearsal_arrangement('guitar', fingerprint),
    public.song_rehearsal_arrangement('voice', fingerprint),
    'catalog:' || song::text, 'file:' || fingerprint);
$$;

-- Normal takes are reusable only if they describe a full run on a fixed
-- timeline. This validates the clock anchors independently of score identity.
create function public.rehearsal_run_duration(a public.shared_attempt)
returns double precision language plpgsql immutable set search_path = ''
as $$
declare
  last_score double precision;
begin
  if jsonb_typeof(a.timing) is distinct from 'array' or a.recording_path is null then return null; end if;
  if jsonb_array_length(a.timing) not between 2 and 30000 then return null; end if;
  if jsonb_typeof(a.timing->-1->1) is distinct from 'number' then return null; end if;
  last_score := (a.timing->-1->>1)::double precision;
  if last_score not between 0.25 and 1800 then return null; end if;
  return last_score;
end;
$$;

create function public.rehearsal_take_issue(a public.shared_attempt, duration double precision)
returns text language plpgsql immutable set search_path = ''
as $$
declare
  point jsonb;
  recorded double precision;
  score double precision;
  offset_seconds double precision;
  prev_recorded double precision;
  prev_score double precision;
begin
  if duration is null or duration <= 0 then return 'missing_timing'; end if;
  if a.rehearsal_guide = 'ode-to-joy:100:v1' then
    if abs(duration - 19.2) > 0.12 then return 'different_run'; end if;
    return public.song_rehearsal_timing_issue(a.rehearsal_guide, a.instrument, a.mode, a.full_run, a.guitar_shift, a.timing);
  end if;
  if public.rehearsal_run_duration(a) is null then return 'missing_timing'; end if;
  if a.full_run is not true or (a.rehearsal_guide is null and a.instrument = 'guitar'
      and (a.mode is distinct from 'trouble' or a.guitar_shift <> 0)) then
    return 'different_run';
  end if;
  for point in select value from jsonb_array_elements(a.timing) with ordinality order by ordinality loop
    if jsonb_typeof(point) <> 'array' then return 'missing_timing'; end if;
    if jsonb_array_length(point) <> 2 or jsonb_typeof(point->0) <> 'number'
      or jsonb_typeof(point->1) <> 'number' then return 'missing_timing'; end if;
    recorded := (point->>0)::double precision;
    score := (point->>1)::double precision;
    if offset_seconds is null then
      if score not between 0 and 0.12 or recorded < score then return 'partial_run'; end if;
      offset_seconds := recorded - score;
    elsif recorded <= prev_recorded or score <= prev_score
      or abs((recorded - prev_recorded) - (score - prev_score)) > 0.08
      or abs(recorded - score - offset_seconds) > 0.08 then
      return 'uneven_timing';
    end if;
    prev_recorded := recorded;
    prev_score := score;
  end loop;
  if abs(prev_score - duration) > 0.12 then return 'partial_run'; end if;
  return null;
end;
$$;

create function public.received_rehearsal_candidate(source_attempt uuid)
returns table (song_title text, own_attempt uuid, can_sync boolean, rehearsal_id uuid)
language sql stable security definer set search_path = ''
as $$
  select a.song_title, own_take.id,
    coalesce(own_take.ready and public.rehearsal_take_issue(a, public.rehearsal_run_duration(a)) is null, false),
    existing.id
  from public.attempt_recipient share
  join public.shared_attempt a on a.id = share.attempt_id and a.user_id = share.sender_id
  cross join lateral (select public.rehearsal_song_key(a.song_id,a.instrument,a.song_fingerprint) as key) arrangement
  left join lateral (
    select peer.id,
      public.rehearsal_take_issue(peer, public.rehearsal_run_duration(a)) is null as ready
    from public.shared_attempt peer
    where peer.user_id = share.recipient_id
      and peer.recording_path = peer.user_id::text || '/' || peer.id::text || '.webm'
      and public.rehearsal_song_key(peer.song_id,peer.instrument,peer.song_fingerprint) = arrangement.key
      and peer.mode is not distinct from a.mode
    order by peer.created_at desc, peer.id desc
    limit 1
  ) own_take on true
  left join public.song_rehearsal existing on existing.creator_id = share.recipient_id and existing.received_attempt_id = a.id
  where share.attempt_id = source_attempt and share.recipient_id = auth.uid()
    and a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
    and arrangement.key is not null;
$$;

create function public.start_received_song_rehearsal(source_attempt uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  candidate record;
  source public.shared_attempt;
  own_take public.shared_attempt;
  song_key text;
  duration double precision;
  created uuid;
begin
  select * into candidate from public.received_rehearsal_candidate(source_attempt);
  if not found then raise exception 'A matching received song is required' using errcode='42501'; end if;
  if candidate.rehearsal_id is not null then return candidate.rehearsal_id; end if;
  select * into source from public.shared_attempt a where a.id=source_attempt;
  select * into own_take from public.shared_attempt a where a.id=candidate.own_attempt;
  song_key := public.rehearsal_song_key(source.song_id, source.instrument, source.song_fingerprint);
  duration := coalesce(
    case when public.rehearsal_take_issue(source,public.rehearsal_run_duration(source)) is null
      then public.rehearsal_run_duration(source) end,
    case when public.rehearsal_take_issue(own_take,public.rehearsal_run_duration(own_take)) is null
      then public.rehearsal_run_duration(own_take) end,
    0);
  insert into public.song_rehearsal(creator_id,request_id,arrangement_key,song_title,arrangement_duration,received_attempt_id,preferred_attempt_id)
    values (me, source_attempt, song_key, source.song_title, duration, source_attempt, candidate.own_attempt)
    on conflict (creator_id, request_id) do nothing returning id into created;
  if not found then
    select id into created from public.song_rehearsal where creator_id=me and request_id=source_attempt;
    return created;
  end if;
  insert into public.song_rehearsal_member(rehearsal_id,user_id,status)
    values (created,me,'accepted'),(created,source.user_id,'accepted');
  -- The sender already shared this exact recording with the only other
  -- member. The recipient confirms use of their own matching take here.
  if public.rehearsal_take_issue(source, duration) is null then
    insert into public.song_rehearsal_track values
      (created,source.user_id,source.id,case when source.instrument='guitar' then 'Guitar' else 'Vocals' end);
  end if;
  if own_take.id is not null and public.rehearsal_take_issue(own_take, duration) is null then
    perform public.submit_song_rehearsal_track(created,own_take.id,case when own_take.instrument='guitar' then 'Guitar' else 'Vocals' end);
  end if;
  return created;
end;
$$;

drop function public.list_song_rehearsals();
create function public.list_song_rehearsals()
returns table (id uuid, arrangement_key text, status text, creator_name text, song_title text,
  arrangement_duration double precision, source_song_id uuid, source_fingerprint text, source_format text,
  source_attempt_id uuid, source_mode text, preferred_attempt_id uuid, uses_recording_guide boolean)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.arrangement_key, m.status, coalesce(nullif(p.display_name,''),p.tag,'Musician'),
    coalesce(r.song_title,case when r.arrangement_key='ode-to-joy' then 'Ode to Joy' end),r.arrangement_duration,
    source.song_id,source.song_fingerprint,source.song_format,
    source.id,source.mode,case when r.creator_id=auth.uid() then r.preferred_attempt_id end,r.uses_recording_guide
  from public.song_rehearsal_member m join public.song_rehearsal r on r.id=m.rehearsal_id
  join public.profiles p on p.id=r.creator_id
  left join public.shared_attempt source on source.id=r.received_attempt_id
  where m.user_id=auth.uid() and m.status in ('pending','accepted')
  order by (m.status='pending') desc,r.created_at desc;
$$;

create or replace function public.list_song_rehearsal_takes(rehearsal uuid)
returns table (id uuid,instrument text,created_at timestamptz,part_name text,timing_issue text)
language sql stable security definer set search_path = ''
as $$
  select a.id,a.instrument,a.created_at,a.part_name,
    public.rehearsal_take_issue(a,coalesce(nullif(r.arrangement_duration,0),public.rehearsal_run_duration(a)))
  from public.song_rehearsal r
  left join public.shared_attempt source on source.id=r.received_attempt_id
  join public.shared_attempt a on a.user_id=auth.uid()
    and public.rehearsal_song_key(a.song_id,a.instrument,a.song_fingerprint)=r.arrangement_key
  where r.id=rehearsal and public.can_open_song_rehearsal(rehearsal)
    and a.recording_path=a.user_id::text || '/' || a.id::text || '.webm'
    and (source.id is null or a.mode is not distinct from source.mode or a.rehearsal_guide is not null)
  order by a.created_at desc,a.id;
$$;

create function public.use_received_recording_as_guide(rehearsal uuid, duration double precision)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.song_rehearsal;
  source public.shared_attempt;
begin
  if not public.can_open_song_rehearsal(rehearsal) or duration is null or duration not between 0.25 and 1800 then
    raise exception 'A full recording is required' using errcode='42501';
  end if;
  select * into entry from public.song_rehearsal where id=rehearsal for update;
  if entry.arrangement_duration > 0 then
    if entry.uses_recording_guide and abs(entry.arrangement_duration-duration) <= 0.12 then return; end if;
    raise exception 'The rehearsal guide changed. Reopen it and record again.' using errcode='22023';
  end if;
  select * into source from public.shared_attempt a where a.id=entry.received_attempt_id
    and a.recording_path=a.user_id::text || '/' || a.id::text || '.webm';
  if not found then raise exception 'The shared recording is unavailable' using errcode='22023'; end if;
  update public.song_rehearsal set arrangement_duration=duration, uses_recording_guide=true where id=rehearsal;
  insert into public.song_rehearsal_track values
    (rehearsal,source.user_id,source.id,case when source.instrument='guitar' then 'Guitar' else 'Vocals' end)
    on conflict (rehearsal_id,user_id) do nothing;
end;
$$;

create or replace function public.add_song_rehearsal_take(rehearsal uuid, attempt uuid, label text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  issue text;
  current_duration double precision;
  take_duration double precision;
begin
  if not public.can_open_song_rehearsal(rehearsal) then
    raise exception 'Accept the rehearsal invitation first' using errcode = '42501';
  end if;
  select arrangement_duration into current_duration from public.song_rehearsal where id=rehearsal for update;
  select t.timing_issue into issue from public.list_song_rehearsal_takes(rehearsal) t where t.id=attempt;
  if not found then raise exception 'Choose a recording of this song' using errcode='42501'; end if;
  if issue is not null then
    raise exception 'This recording cannot be aligned. Record a fresh take with the guide.' using errcode='22023';
  end if;
  if current_duration = 0 then
    select public.rehearsal_run_duration(a) into take_duration from public.shared_attempt a where a.id=attempt;
    update public.song_rehearsal set arrangement_duration=take_duration where id=rehearsal;
  end if;
  perform public.submit_song_rehearsal_track(rehearsal,attempt,label);
end;
$$;

create or replace function public.list_song_rehearsal_tracks(rehearsal uuid)
returns table (user_id uuid,attempt_id uuid,part_label text,contributor_name text,recording_path text,recording_offset double precision)
language sql stable security definer set search_path = ''
as $$
  select t.user_id,t.attempt_id,t.part_label,coalesce(nullif(p.display_name,''),p.tag,'Musician'),
    case when playable.ready then a.recording_path end,
    case when playable.raw_guide then 0::double precision
      when playable.ready then (a.timing->0->>0)::double precision-(a.timing->0->>1)::double precision end
  from public.song_rehearsal_track t
  join public.song_rehearsal r on r.id=t.rehearsal_id
  join public.shared_attempt a on a.id=t.attempt_id and a.user_id=t.user_id
  join public.profiles p on p.id=t.user_id
  cross join lateral (
    select r.uses_recording_guide and a.id=r.received_attempt_id
      and a.recording_path=a.user_id::text || '/' || a.id::text || '.webm' as raw_guide
  ) guide
  cross join lateral (
    select guide.raw_guide or (a.recording_path=a.user_id::text || '/' || a.id::text || '.webm'
      and public.rehearsal_song_key(a.song_id,a.instrument,a.song_fingerprint)=r.arrangement_key
      and public.rehearsal_take_issue(a,r.arrangement_duration) is null) as ready,
      guide.raw_guide
  ) playable
  where t.rehearsal_id=rehearsal and public.can_open_song_rehearsal(rehearsal)
  order by p.display_name,p.tag,t.user_id;
$$;

revoke execute on function public.received_rehearsal_candidate(uuid),
  public.start_received_song_rehearsal(uuid), public.list_song_rehearsals(),
  public.use_received_recording_as_guide(uuid,double precision) from public,anon;
grant execute on function public.received_rehearsal_candidate(uuid),
  public.start_received_song_rehearsal(uuid), public.list_song_rehearsals(),
  public.use_received_recording_as_guide(uuid,double precision) to authenticated;
