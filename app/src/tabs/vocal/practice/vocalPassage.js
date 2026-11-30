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
