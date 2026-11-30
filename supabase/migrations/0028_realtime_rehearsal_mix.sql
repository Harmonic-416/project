-- Publish an update on the membership-protected parent for every mix change,
-- including withdrawals (Realtime cannot filter DELETE events by rehearsal).
alter table public.song_rehearsal add column mix_revision bigint not null default 0;

create function public.bump_song_rehearsal_mix_revision()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.song_rehearsal set mix_revision = mix_revision + 1
    where id = coalesce(new.rehearsal_id, old.rehearsal_id);
  return null;
end;
$$;

revoke all on function public.bump_song_rehearsal_mix_revision() from public;
create trigger rehearsal_mix_changed after insert or update or delete on public.song_rehearsal_track
  for each row execute function public.bump_song_rehearsal_mix_revision();

alter publication supabase_realtime add table public.song_rehearsal;
