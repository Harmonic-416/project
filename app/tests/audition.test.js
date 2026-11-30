import { describe, expect, it } from 'vitest'
import {
  audibleForScoreClick,
  auditionLabel,
  auditionNotes,
  joinNames,
  partsMissingFrom,
  scoreHint,
  toggleAudible,
} from '../src/tabs/vocal/playback/audition.js'

const order = ['P1', 'P2', 'P3', 'P4']
const parts = [
  { id: 'P1', name: 'Lead' },
  { id: 'P2', name: 'Tenor 1' },
  { id: 'P3', name: 'Baritone' },
  { id: 'P4', name: 'Bass' },
]

describe('toggleAudible (shift-click a part tab)', () => {
  it('adds a part, kept in score order', () => {
    expect(toggleAudible([], 'P3', order)).toEqual(['P3'])
    expect(toggleAudible(['P3'], 'P1', order)).toEqual(['P1', 'P3'])
  })

  it('removes a part that was in', () => {
    expect(toggleAudible(['P1', 'P3'], 'P1', order)).toEqual(['P3'])
    expect(toggleAudible(['P3'], 'P3', order)).toEqual([])
  })

  it('does not change the set it was given', () => {
    const before = ['P2']
    toggleAudible(before, 'P4', order)
    expect(before).toEqual(['P2'])
  })
})

describe('audibleForScoreClick (shift-click the score)', () => {
  it('plays just the clicked part when nothing is playing', () => {
    expect(audibleForScoreClick([], 'P2', order)).toEqual(['P2'])
  })

  it('adds the clicked part to an audition in progress', () => {
    expect(audibleForScoreClick(['P4'], 'P2', order)).toEqual(['P2', 'P4'])
    expect(audibleForScoreClick(['P2', 'P4'], 'P4', order)).toEqual(['P2', 'P4'])
  })
})

describe('auditionNotes', () => {
  // A rendered "with all parts" score: practised part P3 on top (partIndex 0).
  const partIds = ['P3', 'P1', 'P2', 'P4']
  const notes = [
    { partIndex: 0, time: 0, duration: 1 },
    { partIndex: 1, time: 1, duration: 1 },
    { partIndex: 1, time: 0, duration: 1 },
    { partIndex: 3, time: 2, duration: 1 },
    { partIndex: 2, time: 2, duration: 1 },
  ]

  it('keeps only the audible parts, from the spot, in time order', () => {
    const out = auditionNotes(notes, partIds, ['P1', 'P4'], 0.5)
    expect(out.map((n) => [partIds[n.partIndex], n.time])).toEqual([
      ['P1', 1],
      ['P4', 2],
    ])
  })

  it('includes a note starting exactly at the spot', () => {
    expect(auditionNotes(notes, partIds, ['P3'], 0)).toHaveLength(1)
  })

  it('plays nothing for parts not in the model', () => {
    expect(auditionNotes(notes, partIds, ['P9'], 0)).toEqual([])
  })
})

describe('partsMissingFrom', () => {
  it('names audible parts a solo view has no notes for', () => {
    const solo = { notes: [{ partIndex: 0 }], partIds: ['P2'] }
    expect(partsMissingFrom(solo, ['P2'])).toEqual([])
    expect(partsMissingFrom(solo, ['P2', 'P4'])).toEqual(['P4'])
  })
})

describe('labels', () => {
  it('joins names in plain English', () => {
    expect(joinNames([])).toBe('')
    expect(joinNames(['Bass'])).toBe('Bass')
    expect(joinNames(['Tenor 1', 'Bass'])).toBe('Tenor 1 and Bass')
    expect(joinNames(['Lead', 'Tenor 1', 'Bass'])).toBe('Lead, Tenor 1 and Bass')
  })

  it('says what is heard and from where', () => {
    expect(auditionLabel(['P2', 'P4'], parts, 5)).toBe('Hearing Tenor 1 and Bass from bar 5')
    expect(auditionLabel(['P1'], parts, 1)).toBe('Hearing Lead')
  })

  it('words the hint for mouse and touch', () => {
    expect(scoreHint({ pickable: true, multiPart: true, touch: false })).toBe(
      'Click a note to start there. Shift-click a note or a part’s name to hear that part on its own.',
    )
    expect(scoreHint({ pickable: true, multiPart: false, touch: true })).toBe(
      'Tap a note to start there. Press and hold a note to hear it from there.',
    )
    expect(scoreHint({ pickable: false, multiPart: true, touch: false })).toBe(
      'Shift-click a note or a part’s name to hear that part on its own.',
    )
  })
})
