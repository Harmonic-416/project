-- Explicit cross-instrument link for the first Songs rehearsal arrangement.
-- Both LF and CRLF copies of the shipped notation have the same score identity.
create function public.song_rehearsal_arrangement(instrument text, fingerprint text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when instrument = 'guitar' and fingerprint in (
      '0e15bf76da119bc5d14775d6f75adb78785523a074b94e09abdbfaa24092ee63',
      'c0220bf95c076ebaaa673022f345c430a33b6c1b990a2c1492503e72b056e737'
    ) then 'ode-to-joy'
    when instrument = 'voice' and fingerprint in (
      '2d70197065611a7777a8ed7530d573447578ed51b662881ac015e77ad7db6d47',
      '6414105ab4493679a7d525e05a0709186b9e690273bc16c9299aa12b33fb84e1'
    ) then 'ode-to-joy'
  end;
$$;

create function public.song_rehearsal_offer(source_attempt uuid, recipients uuid[])
returns text
language sql stable security definer set search_path = ''
as $$
  select public.song_rehearsal_arrangement(source.instrument, source.song_fingerprint)
  from public.shared_attempt source
  where source.id = source_attempt and source.user_id = auth.uid()
    and source.recording_path = source.user_id::text || '/' || source.id::text || '.webm'
    and exists (
      select 1 from public.attempt_recipient r
      join public.shared_attempt peer on peer.user_id = r.recipient_id
      where r.attempt_id = source.id and r.sender_id = source.user_id
        and r.recipient_id = any(recipients)
        and public.song_rehearsal_arrangement(peer.instrument, peer.song_fingerprint)
          = public.song_rehearsal_arrangement(source.instrument, source.song_fingerprint)
    );
$$;

create function public.list_song_rehearsals()
returns table (id uuid, arrangement_key text, status text, creator_name text)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.arrangement_key, m.status, coalesce(nullif(p.display_name, ''), p.tag, 'Musician')
  from public.song_rehearsal_member m
  join public.song_rehearsal r on r.id = m.rehearsal_id
  join public.profiles p on p.id = r.creator_id
  where m.user_id = auth.uid() and m.status in ('pending', 'accepted')
  order by (m.status = 'pending') desc, r.created_at desc;
$$;

create function public.list_song_rehearsal_tracks(rehearsal uuid)
returns table (user_id uuid, attempt_id uuid, part_label text, contributor_name text)
language sql stable security definer set search_path = ''
as $$
  select t.user_id, t.attempt_id, t.part_label, coalesce(nullif(p.display_name, ''), p.tag, 'Musician')
  from public.song_rehearsal_track t
  join public.profiles p on p.id = t.user_id
  where t.rehearsal_id = rehearsal and public.can_open_song_rehearsal(rehearsal)
  order by p.display_name, p.tag, t.user_id;
$$;

create function public.list_song_rehearsal_takes(rehearsal uuid)
returns table (id uuid, instrument text, created_at timestamptz, part_name text)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.instrument, a.created_at, a.part_name
  from public.song_rehearsal r
  join public.shared_attempt a on a.user_id = auth.uid()
    and public.song_rehearsal_arrangement(a.instrument, a.song_fingerprint) = r.arrangement_key
  where r.id = rehearsal and public.can_open_song_rehearsal(rehearsal)
    and a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
  order by a.created_at desc, a.id;
$$;

-- Songs offers only this known score pairing, and validates it again on confirmation.
create function public.start_song_rehearsal(request uuid, source_attempt uuid, recipients uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  arrangement text;
  rehearsal uuid;
begin
  select id into rehearsal from public.song_rehearsal where creator_id = auth.uid() and request_id = request;
  if found then return rehearsal; end if;
  arrangement := public.song_rehearsal_offer(source_attempt, recipients);
  if arrangement is null then
    raise exception 'There is no matching song for this invitation' using errcode = '42501';
  end if;
  return public.create_song_rehearsal(request, arrangement, source_attempt, recipients);
end;
$$;

create function public.add_song_rehearsal_take(rehearsal uuid, attempt uuid, label text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.list_song_rehearsal_takes(rehearsal) t where t.id = attempt) then
    raise exception 'Choose a recording of this song' using errcode = '42501';
  end if;
  perform public.submit_song_rehearsal_track(rehearsal, attempt, label);
end;
$$;

-- Keep the underlying write functions internal so arrangement checks apply to all clients.
revoke execute on function public.create_song_rehearsal(uuid, text, uuid, uuid[]),
  public.submit_song_rehearsal_track(uuid, uuid, text) from authenticated;

revoke execute on function public.song_rehearsal_offer(uuid, uuid[]),
  public.list_song_rehearsals(),
  public.list_song_rehearsal_tracks(uuid),
  public.list_song_rehearsal_takes(uuid),
  public.start_song_rehearsal(uuid, uuid, uuid[]),
  public.add_song_rehearsal_take(uuid, uuid, text) from public, anon;

grant execute on function public.song_rehearsal_offer(uuid, uuid[]),
  public.list_song_rehearsals(),
  public.list_song_rehearsal_tracks(uuid),
  public.list_song_rehearsal_takes(uuid),
  public.start_song_rehearsal(uuid, uuid, uuid[]),
  public.add_song_rehearsal_take(uuid, uuid, text) to authenticated;
