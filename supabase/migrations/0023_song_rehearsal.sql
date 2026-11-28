-- Private membership and explicit contributions for shared song rehearsal.
create table public.song_rehearsal (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  arrangement_key text not null check (length(btrim(arrangement_key)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (creator_id, request_id)
);

create table public.song_rehearsal_member (
  rehearsal_id uuid not null references public.song_rehearsal(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('pending', 'accepted', 'declined')),
  primary key (rehearsal_id, user_id)
);

create index song_rehearsal_member_inbox_idx on public.song_rehearsal_member (user_id);

create table public.song_rehearsal_track (
  rehearsal_id uuid not null,
  user_id uuid not null,
  attempt_id uuid not null references public.shared_attempt(id) on delete cascade,
  part_label text not null check (length(btrim(part_label)) between 1 and 100),
  primary key (rehearsal_id, user_id),
  foreign key (rehearsal_id, user_id)
    references public.song_rehearsal_member(rehearsal_id, user_id) on delete cascade
);

create index song_rehearsal_track_attempt_idx on public.song_rehearsal_track (attempt_id);

alter table public.song_rehearsal enable row level security;
alter table public.song_rehearsal_member enable row level security;
alter table public.song_rehearsal_track enable row level security;

revoke all on public.song_rehearsal, public.song_rehearsal_member, public.song_rehearsal_track
  from public, anon, authenticated;
grant select on public.song_rehearsal, public.song_rehearsal_member, public.song_rehearsal_track
  to authenticated;

create function public.can_open_song_rehearsal(rehearsal uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.song_rehearsal_member m
    where m.rehearsal_id = rehearsal and m.user_id = auth.uid() and m.status = 'accepted'
  );
$$;

create policy song_rehearsal_select on public.song_rehearsal
  for select to authenticated using (public.can_open_song_rehearsal(id));

create policy song_rehearsal_member_select on public.song_rehearsal_member
  for select to authenticated using (user_id = auth.uid() or public.can_open_song_rehearsal(rehearsal_id));

create policy song_rehearsal_track_select on public.song_rehearsal_track
  for select to authenticated using (public.can_open_song_rehearsal(rehearsal_id));

create function public.create_song_rehearsal(request uuid, arrangement text, source_attempt uuid, invitees uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rehearsal uuid;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  select id into rehearsal from public.song_rehearsal
    where creator_id = me and request_id = request;
  if found then
    return rehearsal;
  end if;

  if not exists (
    select 1 from public.shared_attempt a
    where a.id = source_attempt and a.user_id = me
      and a.recording_path = me::text || '/' || a.id::text || '.webm'
  ) then
    raise exception 'A recorded attempt you own is required' using errcode = '42501';
  end if;

  if coalesce(cardinality(invitees), 0) = 0 or exists (
    select 1 from unnest(invitees) as invited(user_id)
    where not exists (
      select 1 from public.attempt_recipient r
      where r.attempt_id = source_attempt and r.sender_id = me and r.recipient_id = invited.user_id
    )
  ) then
    raise exception 'Invite recipients of the recorded take' using errcode = '42501';
  end if;

  insert into public.song_rehearsal (creator_id, request_id, arrangement_key)
    values (me, request, btrim(arrangement))
    on conflict (creator_id, request_id) do nothing
    returning id into rehearsal;

  if not found then
    select id into rehearsal from public.song_rehearsal
      where creator_id = me and request_id = request;
    return rehearsal;
  end if;

  insert into public.song_rehearsal_member (rehearsal_id, user_id, status)
    values (rehearsal, me, 'accepted');

  insert into public.song_rehearsal_member (rehearsal_id, user_id, status)
    select distinct rehearsal, invited.user_id, 'pending'
    from unnest(invitees) as invited(user_id)
    where invited.user_id <> me;

  return rehearsal;
end;
$$;

create function public.respond_to_song_rehearsal(rehearsal uuid, accept boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if accept is null then
    raise exception 'Choose whether to accept' using errcode = '22004';
  end if;

  update public.song_rehearsal_member m
    set status = case when accept then 'accepted' else 'declined' end
    where m.rehearsal_id = rehearsal and m.user_id = auth.uid() and m.status = 'pending';
end;
$$;

create function public.submit_song_rehearsal_track(rehearsal uuid, attempt uuid, label text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if not public.can_open_song_rehearsal(rehearsal) then
    raise exception 'Accept the rehearsal invitation first' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.shared_attempt a
    where a.id = attempt and a.user_id = me
      and a.recording_path = me::text || '/' || a.id::text || '.webm'
  ) then
    raise exception 'Choose a recorded attempt you own' using errcode = '42501';
  end if;

  insert into public.song_rehearsal_track (rehearsal_id, user_id, attempt_id, part_label)
    values (rehearsal, me, attempt, btrim(label))
    on conflict (rehearsal_id, user_id) do update
      set attempt_id = excluded.attempt_id, part_label = excluded.part_label;
end;
$$;

create function public.withdraw_song_rehearsal_track(rehearsal uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.song_rehearsal_track
  where rehearsal_id = rehearsal and user_id = auth.uid();
$$;

-- Return only the storage path for an active contribution. Attempt details
-- remain governed by the existing owner, recipient, and link rules.
create function public.song_rehearsal_recording_path(rehearsal uuid, contributor uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select a.recording_path
  from public.song_rehearsal_track t
  join public.shared_attempt a on a.id = t.attempt_id and a.user_id = t.user_id
  where t.rehearsal_id = rehearsal and t.user_id = contributor
    and a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
    and public.can_open_song_rehearsal(rehearsal);
$$;

create function public.can_read_song_rehearsal_recording(object_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.shared_attempt a
    join public.song_rehearsal_track t on t.attempt_id = a.id and t.user_id = a.user_id
    where a.recording_path = object_path
      and a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
      and public.can_open_song_rehearsal(t.rehearsal_id)
  );
$$;

create policy song_rehearsal_recordings_read on storage.objects
  for select to authenticated
  using (bucket_id = 'recordings' and public.can_read_song_rehearsal_recording(name));

revoke execute on function
  public.can_open_song_rehearsal(uuid),
  public.create_song_rehearsal(uuid, text, uuid, uuid[]),
  public.respond_to_song_rehearsal(uuid, boolean),
  public.submit_song_rehearsal_track(uuid, uuid, text),
  public.withdraw_song_rehearsal_track(uuid),
  public.song_rehearsal_recording_path(uuid, uuid),
  public.can_read_song_rehearsal_recording(text)
  from public, anon;

grant execute on function
  public.can_open_song_rehearsal(uuid),
  public.create_song_rehearsal(uuid, text, uuid, uuid[]),
  public.respond_to_song_rehearsal(uuid, boolean),
  public.submit_song_rehearsal_track(uuid, uuid, text),
  public.withdraw_song_rehearsal_track(uuid),
  public.song_rehearsal_recording_path(uuid, uuid),
  public.can_read_song_rehearsal_recording(text)
  to authenticated;
