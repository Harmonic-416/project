import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  deletePracticeSection,
  fromRow,
  listPracticeSections,
  savePracticeSection,
  toRow,
  updatePracticeSection,
  type PracticeSection,
} from '../../src/lib/practiceSections'
import { hasSupabaseEnv, newClient, newTestUser } from '../helpers'

// Saved practice sections on the account (migration 0029). Needs a project
// with 0029 applied (locally: the Supabase CLI stack).
async function schemaApplied(): Promise<boolean> {
  if (!hasSupabaseEnv) return false
  const { error } = await newClient().from('practice_section').select('id').limit(1)
  return !error
}
const schemaReady = await schemaApplied()

const FINGERPRINT = 'e'.repeat(64)

function section(overrides: Partial<PracticeSection> = {}): Omit<PracticeSection, 'id'> {
  return {
    instrument: 'voice',
    songFingerprint: FINGERPRINT,
    songId: null,
    songTitle: 'Amazing Grace',
    partId: null,
    partName: null,
    first: 4,
    last: 4,
    name: 'Bar 4 · flat on G4',
    note: 'flat on G4',
    source: 'take',
    scores: [{ at: Date.parse('2026-11-30T10:00:00Z'), score: 40 }],
    timesPractised: 1,
    masteredAt: null,
    createdAt: Date.parse('2026-11-30T10:00:00Z'),
    ...overrides,
  }
}

describe('practice section rows (no database)', () => {
  const supabase = {} as SupabaseClient
  it('refuses sections it can’t keep', async () => {
    await expect(savePracticeSection(supabase, section({ songFingerprint: 'x' }))).rejects.toThrow(/fingerprint/)
    await expect(savePracticeSection(supabase, section({ first: 5, last: 4 }))).rejects.toThrow(/whole bars/)
    await expect(savePracticeSection(supabase, section({ name: '  ' }))).rejects.toThrow(/name/)
    await expect(savePracticeSection(supabase, section({ scores: [{ at: 1, score: 120 }] }))).rejects.toThrow(/0 to 100/)
  })

  it('round-trips the app’s shape through a row', () => {
    const app = section({ partId: 'P2', partName: 'Tenor 1', masteredAt: Date.parse('2026-12-01T00:00:00Z') })
    const row = { ...toRow(app), id: 'id-1', created_at: new Date(app.createdAt).toISOString() }
    expect(row).toMatchObject({ first_bar: 4, last_bar: 4, part_name: 'Tenor 1', mastered_at: '2026-12-01T00:00:00.000Z', song_id: null })
    expect(fromRow(row)).toEqual({ ...app, id: 'id-1' })
  })

  it('keeps a catalog song id only when it is one', () => {
    expect(toRow(section({ songId: 'not-a-uuid' })).song_id).toBeNull()
    expect(toRow(section({ songId: '00000000-0000-4000-8000-000000000011' })).song_id).toBe('00000000-0000-4000-8000-000000000011')
  })
})

describe.skipIf(!schemaReady)('practice sections on the account (0029)', () => {
  let me: Awaited<ReturnType<typeof newTestUser>>
  let other: Awaited<ReturnType<typeof newTestUser>>

  beforeAll(async () => {
    ;[me, other] = await Promise.all([newTestUser('sections-me'), newTestUser('sections-other')])
  }, 30_000)

  it('saves, lists, updates and deletes your own sections', async () => {
    const saved = await savePracticeSection(me.supabase, section())
    expect(saved.id).toMatch(/[0-9a-f-]{36}/)
    expect(saved).toMatchObject({ first: 4, last: 4, timesPractised: 1, scores: [{ score: 40 }] })

    const next = await updatePracticeSection(me.supabase, {
      ...saved,
      scores: [...saved.scores, { at: Date.now(), score: 95 }],
      timesPractised: 2,
      masteredAt: Date.now(),
    })
    expect(next.timesPractised).toBe(2)
    expect(next.scores.map((s) => s.score)).toEqual([40, 95])
    expect(next.masteredAt).not.toBeNull()

    expect((await listPracticeSections(me.supabase)).map((s) => s.id)).toContain(saved.id)
    await deletePracticeSection(me.supabase, saved.id)
    expect((await listPracticeSections(me.supabase)).map((s) => s.id)).not.toContain(saved.id)
  })

  it('keeps one row per passage', async () => {
    await savePracticeSection(me.supabase, section({ first: 9, last: 12, name: 'Bars 9–12' }))
    await expect(savePracticeSection(me.supabase, section({ first: 9, last: 12, name: 'Bars 9–12 again' }))).rejects.toBeTruthy()
    // Another part's same bars are another section.
    await savePracticeSection(me.supabase, section({ first: 9, last: 12, name: 'Bars 9–12 · Tenor', partId: 'P2' }))
  })

  it('shows and lets nobody else touch your sections', async () => {
    const mine = await savePracticeSection(me.supabase, section({ first: 20, last: 21, name: 'Bars 20–21' }))
    expect(await listPracticeSections(other.supabase)).toEqual([])
    await expect(updatePracticeSection(other.supabase, { ...mine, timesPractised: 99 })).rejects.toBeTruthy()
    await deletePracticeSection(other.supabase, mine.id)
    expect((await listPracticeSections(me.supabase)).map((s) => s.id)).toContain(mine.id)
  })
})
