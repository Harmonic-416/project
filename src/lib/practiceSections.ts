import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Saved practice sections (migration 0029, change: add-vocal-segment-library):
 * the bars a singer keeps to come back to, across every song, with how each
 * take of them went. One row per section; its recent scores ride along as a
 * small JSON array, so the library is one query. Owner-only.
 *
 * The app's shape (app/src/tabs/shared/sectionLibrary.js) is camelCase with
 * epoch-ms times; toRow / fromRow convert.
 */

export type Instrument = 'voice' | 'guitar'

export interface SectionScore {
  /** Epoch ms. */
  at: number
  /** Share of the passage's notes that landed, 0–100. */
  score: number
}

export interface PracticeSection {
  id: string
  instrument: Instrument
  songFingerprint: string
  songId: string | null
  songTitle: string
  partId: string | null
  partName: string | null
  first: number
  last: number
  name: string
  note: string | null
  source: 'take' | 'manual'
  scores: SectionScore[]
  timesPractised: number
  masteredAt: number | null
  createdAt: number
}

export interface PracticeSectionRow {
  id: string
  instrument: Instrument
  song_id: string | null
  song_fingerprint: string
  song_title: string
  part_id: string | null
  part_name: string | null
  first_bar: number
  last_bar: number
  name: string
  note: string | null
  source: 'take' | 'manual'
  scores: SectionScore[]
  times_practised: number
  mastered_at: string | null
  created_at: string
}

const COLUMNS =
  'id, instrument, song_id, song_fingerprint, song_title, part_id, part_name, first_bar, last_bar, name, note, source, scores, times_practised, mastered_at, created_at'

/** Scores kept on a row (the table checks it too). */
export const MAX_SECTION_SCORES = 20

const FINGERPRINT = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function check(section: Omit<PracticeSection, 'id'>): void {
  if (!FINGERPRINT.test(section.songFingerprint)) throw new Error('A section needs the song file’s SHA-256 fingerprint')
  if (!(Number.isInteger(section.first) && Number.isInteger(section.last) && section.first >= 0 && section.first <= section.last)) {
    throw new Error('A section is a range of whole bars')
  }
  if (!section.name.trim()) throw new Error('A section needs a name')
  if (section.scores.length > MAX_SECTION_SCORES) throw new Error(`A section keeps at most ${MAX_SECTION_SCORES} scores`)
  for (const s of section.scores) {
    if (!(Number.isFinite(s.at) && Number.isFinite(s.score) && s.score >= 0 && s.score <= 100)) {
      throw new Error('A section score is from 0 to 100, with its time')
    }
  }
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

/** What gets written for a section (everything but the id and created_at, which the table fills). */
export function toRow(section: Omit<PracticeSection, 'id'>): Omit<PracticeSectionRow, 'id' | 'created_at'> {
  return {
    instrument: section.instrument,
    song_id: section.songId && UUID.test(section.songId) ? section.songId : null,
    song_fingerprint: section.songFingerprint,
    song_title: section.songTitle.slice(0, 300),
    part_id: section.partId,
    part_name: section.partName,
    first_bar: section.first,
    last_bar: section.last,
    name: section.name.slice(0, 200),
    note: section.note ? section.note.slice(0, 200) : null,
    source: section.source,
    scores: section.scores,
    times_practised: section.timesPractised,
    mastered_at: iso(section.masteredAt),
  }
}

export function fromRow(row: PracticeSectionRow): PracticeSection {
  return {
    id: row.id,
    instrument: row.instrument,
    songFingerprint: row.song_fingerprint,
    songId: row.song_id,
    songTitle: row.song_title,
    partId: row.part_id,
    partName: row.part_name,
    first: row.first_bar,
    last: row.last_bar,
    name: row.name,
    note: row.note,
    source: row.source,
    scores: (row.scores ?? []).map((s) => ({ at: Number(s.at), score: Number(s.score) })),
    timesPractised: row.times_practised,
    masteredAt: row.mastered_at ? Date.parse(row.mastered_at) : null,
    createdAt: Date.parse(row.created_at),
  }
}

/** Every section of the signed-in user (for one instrument), oldest first. */
export async function listPracticeSections(supabase: SupabaseClient, instrument: Instrument = 'voice'): Promise<PracticeSection[]> {
  const { data, error } = await supabase
    .from('practice_section')
    .select(COLUMNS)
    .eq('instrument', instrument)
    .order('created_at', { ascending: true })
  if (error) throw error
  return ((data ?? []) as PracticeSectionRow[]).map(fromRow)
}

/** Save a new section; returns it with the id and time the table gave it. */
export async function savePracticeSection(supabase: SupabaseClient, section: Omit<PracticeSection, 'id'>): Promise<PracticeSection> {
  check(section)
  const { data, error } = await supabase
    .from('practice_section')
    .insert({ ...toRow(section), created_at: iso(section.createdAt) })
    .select(COLUMNS)
    .single()
  if (error) throw error
  return fromRow(data as PracticeSectionRow)
}

/** Write a section's changed stats (scores, times practised, mastered) and name. */
export async function updatePracticeSection(supabase: SupabaseClient, section: PracticeSection): Promise<PracticeSection> {
  check(section)
  const row = toRow(section)
  const { data, error } = await supabase
    .from('practice_section')
    .update({
      name: row.name,
      note: row.note,
      scores: row.scores,
      times_practised: row.times_practised,
      mastered_at: row.mastered_at,
      updated_at: new Date().toISOString(),
    })
    .eq('id', section.id)
    .select(COLUMNS)
    .single()
  if (error) throw error
  return fromRow(data as PracticeSectionRow)
}

export async function deletePracticeSection(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from('practice_section').delete().eq('id', id)
  if (error) throw error
}
