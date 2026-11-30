import { describeEdit, noteName } from '../../../app/src/tabs/vocal/arrange/agent/report.js'
import { position } from '../../../app/src/tabs/vocal/arrange/agent/draft.js'

/**
 * What the arranger agent did on one song, against the plain arranger, as
 * lines of text for replay.js (the dev loop of README "Agent"): every
 * melody edit applied (or why the answer was refused), and the chords
 * half-bar by half-bar, today's (the baseline, songChords') beside the
 * verified ones. `detail` is orchestrate.js's onDetail ({ draft, melody,
 * harmony }), uncapped. `all` lists every half-bar, not just the changed.
 */
export function compareLines({ draft, melody, harmony }, { all = false } = {}) {
  const lines = []
  const where = (bar, beat) => `bar ${String(bar).padStart(3)}${beat != null ? `, beat ${String(Math.round(beat * 100) / 100).padEnd(4)}` : '           '}`
  const ids = (e) => (e.op === 'merge' ? e.ids.join('+') : e.id)

  const kept = melody.notes.length
  lines.push(`Melody: ${melody.status}${melody.reason ? ` (${melody.reason}${melody.error ? `: ${melody.error}` : ''})` : ''} after ${melody.attempts} attempt${melody.attempts === 1 ? '' : 's'}; ${melody.applied.length} edits; ${draft.notes.length} notes in the draft, ${kept} written`)
  for (const e of melody.applied) {
    const from = e.from ? ` [${noteName(e.from.midi)}]` : ''
    lines.push(`  ${where(e.bar, e.beat)}  ${e.op.padEnd(15)} ${ids(e)}${from}: ${describeEdit(e, draft.words)} (${e.confidence}) — ${e.reason}`)
  }
  for (const r of melody.rejected ?? []) lines.push(`  rejected edit ${r.index} (${r.op} ${r.id ?? ''}): ${r.code}: ${r.message}`)
  for (const f of melody.status === 'verified' ? [] : melody.failures) lines.push(`  [${f.code}] ${f.message}`)
  for (const u of melody.unsure) {
    const note = draft.notes.find((n) => n.id === u.ids?.[0])
    const at = note ? position(note.start, draft.grid.beatsPerBar) : { bar: '?', beat: null }
    lines.push(`  unsure ${where(at.bar, at.beat)} ${u.ids?.join(', ')}: ${u.note}`)
  }
  if (melody.summary) lines.push(`  “${melody.summary}”`)

  if (harmony.status === 'skipped') {
    lines.push(`Chords: skipped (${harmony.reason})`)
    return lines
  }
  const rows = harmony.halfBars ?? []
  const changed = rows.filter((h) => h.chord !== h.baseline)
  lines.push(`Chords: ${harmony.status}${harmony.reason ? ` (${harmony.reason}${harmony.error ? `: ${harmony.error}` : ''})` : ''} after ${harmony.attempts} attempt${harmony.attempts === 1 ? '' : 's'}${harmony.keyName ? `, key ${harmony.keyName}` : ''}; ${changed.length} of ${rows.length} half-bars differ from the baseline`)
  const why = new Map((harmony.changes ?? []).map((c) => [`${c.bar}:${c.half}`, c.why]))
  lines.push(`  ${'half-bar'.padEnd(10)} ${'baseline'.padEnd(8)} agent`)
  for (const h of all ? rows : changed) {
    const mark = h.chord !== h.baseline ? `  ← ${h.evidence ?? ''}${why.get(`${h.bar}:${h.half}`) ? `: ${why.get(`${h.bar}:${h.half}`)}` : ''}` : ''
    lines.push(`  ${`${h.bar}${h.half ? '½' : ''}`.padEnd(10)} ${String(h.baseline ?? '—').padEnd(8)} ${h.chord ?? '—'}${mark}`)
  }
  for (const f of harmony.status === 'verified' ? [] : harmony.failures) lines.push(`  [${f.code}] ${f.message}`)
  for (const u of harmony.unsure ?? []) lines.push(`  unsure bar ${u.bar}${u.half ? '½' : ''}: ${u.note}`)
  if (harmony.summary) lines.push(`  “${harmony.summary}”`)
  return lines
}
