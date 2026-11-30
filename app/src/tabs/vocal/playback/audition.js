/**
 * Auditioning parts, MuseScore style: hear one part (or a few) from a spot
 * without changing the part you practise. Plain data in, plain data out;
 * useAudition.js does the sound and the playhead.
 *
 * The audible set is a list of part ids, kept in score order (`order`, the
 * ids as PartTabs lists them) so labels read the same however it was built.
 */

const EPS = 1e-6

function inOrder(ids, order) {
  if (!order?.length) return ids
  const rank = new Map(order.map((id, i) => [id, i]))
  return [...ids].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity))
}

/** Shift-click / long-press on a part's tab: in if it was out, out if it was in. */
export function toggleAudible(audible, partId, order) {
  return audible.includes(partId)
    ? audible.filter((id) => id !== partId)
    : inOrder([...audible, partId], order)
}

/**
 * Shift-click / long-press on the score: that part from there. Starting
 * fresh, it's that part alone; during an audition it joins the parts
 * already playing, so you can build up a chord of parts from the score too.
 */
export function audibleForScoreClick(audible, partId, order) {
  if (!audible.length) return [partId]
  return audible.includes(partId) ? audible : inOrder([...audible, partId], order)
}

/**
 * The notes to play: those of the audible parts that start at or after
 * `from`, in time order. `partIds[note.partIndex]` names each note's part
 * (scoreModel.partIds).
 */
export function auditionNotes(notes, partIds, audible, from = 0) {
  const wanted = new Set(audible)
  return notes
    .filter((n) => wanted.has(partIds?.[n.partIndex]) && n.time + EPS >= from)
    .sort((a, b) => a.time - b.time)
}

/** Which of `audible` the model has notes for (a solo view only has the practised part). */
export function partsMissingFrom(model, audible) {
  const present = new Set((model?.notes ?? []).map((n) => model.partIds?.[n.partIndex]))
  return audible.filter((id) => !present.has(id))
}

/** "Bass 1", "Bass 1 and Tenor 1", "Bass 1, Tenor 1 and Lead". */
export function joinNames(names) {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The one-line how-to under the score. `pickable`: a click sets the start
 * point; `multiPart`: there are part tabs to audition from too; `touch`: no
 * shift key, so press and hold.
 */
export function scoreHint({ pickable, multiPart, touch }) {
  const where = multiPart ? 'a note or a part’s name' : 'a note'
  const what = multiPart ? 'hear that part on its own' : 'hear it from there'
  const audition = touch ? `Press and hold ${where} to ${what}.` : `Shift-click ${where} to ${what}.`
  if (!pickable) return audition
  return `${touch ? 'Tap' : 'Click'} a note to start there. ${audition}`
}

/** The status line while auditioning: "Hearing Bass 1 and Tenor 1 from bar 5". */
export function auditionLabel(audible, parts, bar) {
  const names = audible.map((id) => parts.find((p) => p.id === id)?.name ?? id)
  return `Hearing ${joinNames(names)}${bar > 1 ? ` from bar ${bar}` : ''}`
}
