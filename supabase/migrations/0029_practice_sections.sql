-- Saved practice sections (change: add-vocal-segment-library).
--
-- The bars a singer keeps to come back to: a take's trouble spot saved with
-- one tap ("Bars 12–16 · Tenor 1 · flat on A4"), or any selection saved by
-- hand. Each later take of exactly those bars adds its score, so the library
-- can list every section across songs worst first, with its last and best
-- score, how often it was sung and a small trend, and let a section that has
-- been sung well a few times be marked mastered.
--
-- Signed-out sections stay in the browser's localStorage and move here on
-- sign-in (app/src/tabs/shared/sectionStore.js). Like the rest of practice
-- history (0014, 0015) the rows are the owner's alone.
--
-- `scores` is the recent history, oldest first: [{ "at": epoch ms, "score": 0–100 }],
-- at most 20 entries; `times_practised` counts every take, also the ones the
-- array has dropped. Bars are the numbers printed on the score (a pickup is 0).

create table public.practice_section (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  instrument text not null default 'voice' check (instrument in ('voice', 'guitar')),
  song_id uuid references public.song (id) on delete set null,
  song_fingerprint text not null check (song_fingerprint ~ '^[0-9a-f]{64}$'),
  song_title text not null default '' check (length(song_title) <= 300),
  part_id text check (length(part_id) <= 200),
  part_name text check (length(part_name) <= 200),
  first_bar integer not null check (first_bar >= 0),
  last_bar integer not null,
  name text not null check (length(btrim(name)) between 1 and 200),
  note text check (length(note) <= 200),
  source text not null default 'manual' check (source in ('take', 'manual')),
  scores jsonb not null default '[]'::jsonb
    check (jsonb_typeof(scores) = 'array' and jsonb_array_length(scores) <= 20),
  times_practised integer not null default 0 check (times_practised >= 0),
  mastered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (last_bar >= first_bar)
);

-- One section per passage: the same song file, part and bars saved twice is one row.
create unique index practice_section_passage_idx
  on public.practice_section (user_id, instrument, song_fingerprint, coalesce(part_id, ''), first_bar, last_bar);

alter table public.practice_section enable row level security;

create policy "practice_section_select_own" on public.practice_section
  for select to authenticated using (auth.uid() = user_id);

create policy "practice_section_insert_own" on public.practice_section
  for insert to authenticated with check (auth.uid() = user_id);

create policy "practice_section_update_own" on public.practice_section
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "practice_section_delete_own" on public.practice_section
  for delete to authenticated using (auth.uid() = user_id);
