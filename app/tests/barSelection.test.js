import { describe, expect, it } from 'vitest'
import { barAtX, dragBars, isWholeSong, selectionLabel, tapBar, toEnd } from '../src/tabs/vocal/practice/barSelection.js'
import { judgePassage, vocalPassage } from '../src/tabs/vocal/practice/vocalPassage.js'

const bars = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({ number, time: number * 2 }))

describe('picking bars on the score (a selection is a passage)', () => {
  it('first tap picks a bar, a second stretches to it, a third starts again', () => {
    let s = tapBar(null, 5)
    expect(s).toEqual({ first: 5, last: 5, loop: false })
    s = tapBar(s, 8)
    expect(s).toMatchObject({ first: 5, last: 8 })
    s = tapBar(s, 2)
    expect(s).toEqual({ first: 2, last: 2, loop: false })
    // stretching backwards keeps the first bar first
    expect(tapBar({ first: 6, last: 6, loop: false }, 3)).toMatchObject({ first: 3, last: 6 })
  })

  it('a tap on the only selected bar clears it', () => {
    expect(tapBar({ first: 4, last: 4, loop: true }, 4)).toBeNull()
  })

  it('shift-click stretches a range from the bar it started at, and keeps repeat', () => {
    const s = tapBar(tapBar({ first: 3, last: 3, loop: true }, 6), 1, { extend: true })
    expect(s).toMatchObject({ first: 1, last: 3, loop: true })
    expect(tapBar(null, 7, { extend: true })).toEqual({ first: 7, last: 7, loop: false })
  })

  it('a mouse drag covers the bars between its ends', () => {
    expect(dragBars(null, 6, 2)).toMatchObject({ first: 2, last: 6, loop: false })
    expect(dragBars({ first: 1, last: 1, loop: true }, 3, 4)).toMatchObject({ first: 3, last: 4, loop: true })
  })

  it('stretches to the end, names the range, and knows the whole song', () => {
    expect(toEnd({ first: 3, last: 4, loop: false }, bars)).toMatchObject({ first: 3, last: 8 })
    expect(selectionLabel({ first: 3, last: 3 })).toBe('Bar 3')
    expect(selectionLabel({ first: 3, last: 6 })).toBe('Bars 3–6')
    expect(selectionLabel({ first: 0, last: 2 })).toBe('Pickup–bar 2')
    expect(selectionLabel(null)).toBe('Whole song')
    expect(isWholeSong({ first: 0, last: 8 }, bars)).toBe(true)
    expect(isWholeSong({ first: 1, last: 8 }, bars)).toBe(false)
  })

  it('turns a click position into the bar under it, the first of a repeated bar', () => {
    const boxes = [
      { number: 1, left: 40, right: 140 },
      { number: 2, left: 140, right: 260 },
      { number: 3, left: 40, right: 140 }, // a repeat plays bar 1's measure again
    ]
    expect(barAtX(boxes, 100)).toBe(1)
    expect(barAtX(boxes, 140)).toBe(2)
    expect(barAtX(boxes, 10)).toBeNull() // the clef
    expect(barAtX(boxes, 400)).toBeNull()
  })

  it('a picked range becomes the passage every mode plays, in score seconds', () => {
    expect(vocalPassage(bars, tapBar(tapBar(null, 2), 4), 18)).toMatchObject({ first: 2, last: 4, start: 4, end: 10 })
    expect(vocalPassage(bars, toEnd(tapBar(null, 7), bars), 18)).toMatchObject({ start: 14, end: 18 })
  })
})

describe('a passage take is scored over its bars only', () => {
  const line = [0, 1, 2, 3, 4, 5].map((i) => ({ index: i * 2, time: i * 2 + 0.5, duration: 1 }))
  const judged = {
    hit: [line[0], line[2], line[3]],
    missed: [line[1], line[4], line[5]],
    total: 6,
    verdicts: ['hit', 'miss', 'hit', 'hit', 'miss', 'miss'],
  }

  it('judges only the notes inside the passage and leaves the rest unjudged', () => {
    const passage = { start: 2, end: 8 } // notes at 2.5, 4.5, 6.5
    const out = judgePassage(judged, line, passage)
    expect(out.total).toBe(3)
    expect(out.line.map((n) => n.time)).toEqual([2.5, 4.5, 6.5])
    expect(out.hit.map((n) => n.time)).toEqual([4.5, 6.5])
    expect(out.missed.map((n) => n.time)).toEqual([2.5])
    expect(out.verdicts).toEqual([null, 'miss', 'hit', 'hit', null, null])
  })

  it('leaves a take of the whole song as it was', () => {
    const out = judgePassage(judged, line, null)
    expect(out.total).toBe(6)
    expect(out.verdicts).toEqual(judged.verdicts)
    expect(out.line).toBe(line)
  })
})
