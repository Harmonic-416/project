export function vocalPassage(bars, selection, duration) {
  if (!selection) return null
  const first = bars.findIndex((bar) => bar.number === selection.first)
  const last = bars.findIndex((bar) => bar.number === selection.last)
  if (first < 0 || last < first) return null
  const start = bars[first].time
  const end = bars[last + 1]?.time ?? duration
  return end > start ? { ...selection, start, end } : null
}

export function passageNotes(notes, passage) {
  return passage ? notes.filter(({ time }) => time >= passage.start && time < passage.end) : notes
}

/**
 * A take judged over the whole line (share/sharedAttempt.js judgeNotes), cut
 * down to the passage it was sung over: only the passage's notes count as hit
 * or missed, the total is the passage's notes, and every verdict outside it
 * is null — "not judged", which is how history tells a passage take from a
 * take of the song (practice/practiceSession.js isPassageAttempt). Without a
 * passage the take is returned as it was. `line` is the judged melody
 * (practiceLogic melodyLine), each note carrying `index` into the score.
 */
export function judgePassage(judged, line, passage) {
  if (!passage) return { ...judged, line }
  const inside = passageNotes(line, passage)
  const indexes = new Set(inside.map((note) => note.index))
  return {
    ...judged,
    line: inside,
    hit: passageNotes(judged.hit, passage),
    missed: passageNotes(judged.missed, passage),
    total: inside.length,
    verdicts: judged.verdicts.map((verdict, i) => (indexes.has(line[i]?.index) ? verdict : null)),
  }
}
