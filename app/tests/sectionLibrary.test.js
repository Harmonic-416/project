import { describe, expect, it } from 'vitest'
import {
  MASTERY_SCORE,
  MASTERY_TAKES,
  MAX_SCORES,
  TREND_POINTS,
  findSection,
  makeSection,
  recordPractice,
  sectionName,
  sectionStats,
  sectionsForSong,
  setMastered,
  sortSections,
  spotNote,
  spotScore,
  validSections,
} from '../src/tabs/shared/sectionLibrary.js'

const SONG = 'a'.repeat(64)
const base = { songFingerprint: SONG, songTitle: 'Amazing Grace' }
let ids = 0
const make = (fields) => makeSection({ id: `s${(ids += 1)}`, ...base, at: 1000, ...fields })
const noteName = (midi) => ({ 69: 'A4', 67: 'G4' })[midi] ?? `m${midi}`

describe('naming a section', () => {
  it('names the bars, the part when there is a choice, and what went wrong', () => {
    expect(sectionName({ first: 12, last: 16, partName: 'Tenor 1', note: 'flat on A4' })).toBe('Bars 12–16 · Tenor 1 · flat on A4')
    expect(sectionName({ first: 3, last: 3 })).toBe('Bar 3')
    expect(sectionName({ first: 0, last: 1, note: 'not heard' })).toBe('Pickup–bar 1 · not heard')
  })

  it('says what a take heard in a few words', () => {
    expect(spotNote({ direction: 'flat', worstNote: 69 }, noteName)).toBe('flat on A4')
    expect(spotNote({ direction: 'sharp', worstNote: null }, noteName)).toBe('sharp')
    expect(spotNote({ direction: 'mixed', worstNote: 67 }, noteName)).toBe('unsteady on G4')
    expect(spotNote({ direction: 'silent', worstNote: null }, noteName)).toBe('not heard')
  })

  it('scores a spot by the share of its notes that landed', () => {
    expect(spotScore({ hit: 3, total: 4 })).toBe(75)
    expect(spotScore({ hit: 0, total: 0 })).toBeNull()
  })

  it('refuses a range that isn’t whole bars', () => {
    expect(() => make({ first: 4, last: 3 })).toThrow(/whole bars/)
    expect(() => make({ first: 1.5, last: 3 })).toThrow(/whole bars/)
  })
})

describe('practising a section', () => {
  it('starts from the take it came from, or empty when saved by hand', () => {
    const fromTake = make({ first: 4, last: 4, score: 40, source: 'take', note: 'flat on G4' })
    expect(fromTake).toMatchObject({ name: 'Bar 4 · flat on G4', timesPractised: 1, scores: [{ at: 1000, score: 40 }] })
    const byHand = make({ first: 2, last: 5 })
    expect(byHand).toMatchObject({ timesPractised: 0, scores: [], masteredAt: null, source: 'manual' })
    expect(sectionStats(byHand)).toMatchObject({ last: null, best: null, times: 0, trend: [], canMaster: false })
  })

  it('adds each take’s score, keeps the latest MAX_SCORES and counts them all', () => {
    let s = make({ first: 1, last: 2 })
    for (let i = 0; i < MAX_SCORES + 5; i += 1) s = recordPractice(s, i * 2, 2000 + i)
    expect(s.scores).toHaveLength(MAX_SCORES)
    expect(s.timesPractised).toBe(MAX_SCORES + 5)
    expect(s.scores.at(-1)).toEqual({ at: 2000 + MAX_SCORES + 4, score: (MAX_SCORES + 4) * 2 })
    expect(recordPractice(s, 140).scores.at(-1).score).toBe(100) // clamped
    expect(recordPractice(s, Number.NaN)).toBe(s)
  })

  it('reports last, best, trend and when it can be mastered', () => {
    let s = make({ first: 1, last: 2, score: 50 })
    s = recordPractice(s, 92, 2000)
    s = recordPractice(s, 70, 3000)
    expect(sectionStats(s)).toMatchObject({ last: 70, best: 92, times: 3, trend: [50, 92, 70], well: 1, canMaster: false, lastAt: 3000 })
    for (let i = 1; i < MASTERY_TAKES; i += 1) s = recordPractice(s, MASTERY_SCORE, 3000 + i)
    expect(sectionStats(s).canMaster).toBe(true)
    for (let i = 0; i < 20; i += 1) s = recordPractice(s, 95, 5000 + i)
    expect(sectionStats(s).trend).toHaveLength(TREND_POINTS)
    const mastered = setMastered(s, true, 9000)
    expect(sectionStats(mastered)).toMatchObject({ mastered: true, canMaster: false })
    expect(setMastered(mastered, false).masteredAt).toBeNull()
  })
})

describe('library order', () => {
  it('puts the worst first, never-sung before them, mastered after everything', () => {
    const good = recordPractice(make({ first: 1, last: 1, score: 60 }), 85, 5000)
    const bad = make({ first: 2, last: 2, score: 20 })
    const unsung = make({ first: 3, last: 3 })
    const middling = make({ first: 4, last: 4, score: 50 })
    const done = setMastered(make({ first: 5, last: 5, score: 10 }), true, 7000)
    const doneLater = setMastered(make({ first: 6, last: 6, score: 100 }), true, 8000)
    expect(sortSections([good, done, middling, doneLater, bad, unsung]).map((s) => s.first)).toEqual([3, 2, 4, 1, 6, 5])
  })

  it('breaks a tie with the one sung longest ago', () => {
    const recent = recordPractice(make({ first: 1, last: 1 }), 40, 9000)
    const older = recordPractice(make({ first: 2, last: 2 }), 40, 3000)
    expect(sortSections([recent, older]).map((s) => s.first)).toEqual([2, 1])
  })
})

describe('finding sections', () => {
  const a = make({ first: 9, last: 12, partId: 'P1', partName: 'Tenor 1' })
  const b = make({ first: 1, last: 2, partId: 'P1', partName: 'Tenor 1' })
  const c = make({ first: 1, last: 2, partId: 'P2', partName: 'Bass' })
  const d = make({ first: 1, last: 2, songFingerprint: 'b'.repeat(64) })

  it('lists one song part’s sections in score order', () => {
    expect(sectionsForSong([a, b, c, d], { songFingerprint: SONG, partId: 'P1' }).map((s) => s.id)).toEqual([b.id, a.id])
    expect(sectionsForSong([a, b, c, d], { songFingerprint: SONG, partId: null })).toEqual([])
  })

  it('finds the section for exactly a passage', () => {
    expect(findSection([a, b, c, d], { songFingerprint: SONG, partId: 'P2', first: 1, last: 2 })).toBe(c)
    expect(findSection([a, b, c, d], { songFingerprint: SONG, partId: 'P2', first: 1, last: 3 })).toBeNull()
  })

  it('drops anything malformed read back from storage', () => {
    expect(validSections([a, { ...b, first: 5, last: 2 }, { ...c, scores: [{ at: 1, score: 'x' }] }, null, 'junk'])).toEqual([a])
    expect(validSections('nope')).toEqual([])
  })
})
