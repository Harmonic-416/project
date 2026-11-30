import { spotLabel } from './takeSummary.js'

/**
 * Picking bars on the score itself (change: add-vocal-segment-library). A
 * selection is the same `{ first, last, loop }` passage the Practice passage
 * picker writes (practice/vocalPassage.js turns it into score seconds), so
 * clicking bars, the dropdowns, a saved section and a take's trouble spot all
 * set one thing. Bars are named by the number printed over them
 * (scoreModel.bars[].number; a pickup is 0).
 *
 * Tapping works on a phone, where a drag would fight the strip's sideways
 * scroll: the first tap picks a bar, a tap on another bar stretches the
 * selection to it, a tap on the only selected bar clears it, and a tap with a
 * range already picked starts again from that bar. Shift-click (and a mouse
 * drag) stretch from the bar the selection started at.
 */

/** The selection after a tap on bar `number`; null clears it. */
export function tapBar(selection, number, { extend = false } = {}) {
  const loop = selection?.loop ?? false
  if (!selection) return { first: number, last: number, loop }
  const single = selection.first === selection.last
  if (extend || (single && number !== selection.first)) {
    const anchor = selection.anchor ?? selection.first
    return { first: Math.min(anchor, number), last: Math.max(anchor, number), loop, anchor }
  }
  if (single && number === selection.first) return null
  return { first: number, last: number, loop }
}

/** A mouse drag from bar `anchor` to bar `number`. */
export function dragBars(selection, anchor, number) {
  return { first: Math.min(anchor, number), last: Math.max(anchor, number), loop: selection?.loop ?? false, anchor }
}

/** The selection stretched to the last bar of the score ("to the end"). */
export function toEnd(selection, bars) {
  if (!selection || !bars.length) return selection
  return { ...selection, last: bars.at(-1).number }
}

/** "Bar 5", "Bars 5–8", "Pickup–bar 3", or the whole song. */
export function selectionLabel(selection) {
  return selection ? spotLabel(selection.first, selection.last) : 'Whole song'
}

/** Whether the selection covers every bar (then it is just the song). */
export function isWholeSong(selection, bars) {
  return Boolean(selection && bars.length && selection.first === bars[0].number && selection.last === bars.at(-1).number)
}

/**
 * Which bar is under `x` (px in the score strip's scrolling content), from
 * the boxes measured off the rendered score: [{ number, left, right }] in
 * score order. With repeats one printed bar is played twice and has two
 * entries with the same box; the first is the one picked. Null between or
 * outside the bars (the clef, the margins).
 */
export function barAtX(boxes, x) {
  for (const box of boxes) if (x >= box.left && x < box.right) return box.number
  return null
}
