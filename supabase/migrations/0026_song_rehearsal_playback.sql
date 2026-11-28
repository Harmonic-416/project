-- Accepted members receive only contribution playback metadata. Older,
-- incompatible contributions remain labeled but cannot be played in the mix.
drop function public.list_song_rehearsal_tracks(uuid);
create function public.list_song_rehearsal_tracks(rehearsal uuid)
returns table (
  user_id uuid, attempt_id uuid, part_label text, contributor_name text,
  recording_path text, recording_offset double precision
)
language sql stable security definer set search_path = ''
as $$
  select t.user_id, t.attempt_id, t.part_label, coalesce(nullif(p.display_name, ''), p.tag, 'Musician'),
    case when playable.ready then a.recording_path end,
    case when playable.ready then (a.timing->0->>0)::double precision - (a.timing->0->>1)::double precision end
  from public.song_rehearsal_track t
  join public.song_rehearsal r on r.id = t.rehearsal_id
  join public.shared_attempt a on a.id = t.attempt_id and a.user_id = t.user_id
  join public.profiles p on p.id = t.user_id
  cross join lateral (
    select a.recording_path = a.user_id::text || '/' || a.id::text || '.webm'
      and public.song_rehearsal_arrangement(a.instrument, a.song_fingerprint) = r.arrangement_key
      and public.song_rehearsal_timing_issue(a.rehearsal_guide, a.instrument, a.mode, a.full_run, a.guitar_shift, a.timing) is null as ready
  ) playable
  where t.rehearsal_id = rehearsal and public.can_open_song_rehearsal(rehearsal)
  order by p.display_name, p.tag, t.user_id;
$$;
revoke execute on function public.list_song_rehearsal_tracks(uuid) from public, anon;
grant execute on function public.list_song_rehearsal_tracks(uuid) to authenticated;
