/**
 * A small MusicXML (partwise, uncompressed) reader for the bench: enough to
 * read the repo's songs and any arranger's output. Times are in quarter
 * notes from the start of the first measure.
 *
 *   readMusicXml(xml) → {
 *     title, tempo (BPM of the first metronome / <sound tempo>, or null),
 *     fifths, mode, beats, beatType (first time signature),
 *     measures: [{ number, start, length }] (from the first part),
 *     harmonies: [{ start, root (0…11), kind ('maj'|'min'|'7'|…), label }],
 *     parts: [{ id, name, notes: [{ start, end, midi, voice, lyric, syllabic }],
 *               rests: [{ start, end, voice, measure }] }]
 *   }
 * Ties are merged into one note; grace notes and cue notes are skipped.
 */

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** MusicXML <kind> → the bench's chord kinds (see lib/chords.js). */
export const XML_KIND = {
  major: 'maj', minor: 'min', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7',
  'minor-seventh': 'm7', 'diminished-seventh': 'dim7', 'augmented-seventh': 'aug7', 'half-diminished': 'hdim7',
  'major-minor': 'minmaj7', 'major-sixth': 'maj6', 'minor-sixth': 'min6', 'dominant-ninth': '9', 'major-ninth': 'maj9',
  'minor-ninth': 'min9', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5', none: 'N',
}

const text = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))
  return m ? m[1].trim() : null
}
const num = (block, tag, fallback = null) => {
  const t = text(block, tag)
  return t === null ? fallback : Number(t)
}

/** Top-level elements of a measure, in order: [{ tag, body }]. */
function children(measure) {
  const out = []
  const re = /<(note|backup|forward|attributes|harmony|direction|sound)(\s[^>]*)?(\/>|>)/g
  let m
  while ((m = re.exec(measure))) {
    const tag = m[1]
    if (m[3] === '/>') {
      out.push({ tag, body: m[0] })
      continue
    }
    const close = `</${tag}>`
    // Elements of these kinds don't nest inside themselves.
    const end = measure.indexOf(close, re.lastIndex)
    if (end < 0) break
    out.push({ tag, body: measure.slice(m.index, end + close.length) })
    re.lastIndex = end + close.length
  }
  return out
}

export function readMusicXml(xml) {
  const names = {}
  for (const m of xml.matchAll(/<score-part\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/score-part>/g)) names[m[1]] = text(m[2], 'part-name') ?? m[1]
  const out = {
    title: text(xml, 'work-title') ?? text(xml, 'movement-title'),
    tempo: null,
    fifths: 0,
    mode: 'major',
    beats: 4,
    beatType: 4,
    measures: [],
    harmonies: [],
    parts: [],
  }
  let firstPart = true
  for (const pm of xml.matchAll(/<part\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/part>/g)) {
    const [, id, body] = pm
    const part = { id, name: names[id] ?? id, notes: [], rests: [], measures: 0, badMeasures: 0 }
    let divisions = 1
    let measureStart = 0
    let beats = 4
    let beatType = 4
    const open = new Map() // tied notes waiting for their stop: `${voice}:${midi}` → note
    let measureIndex = 0
    for (const mm of body.matchAll(/<measure\s([^>]*)>([\s\S]*?)<\/measure>/g)) {
      const number = (mm[1].match(/number="([^"]+)"/) ?? [])[1] ?? String(measureIndex + 1)
      let cursor = 0 // divisions into the measure
      let reached = 0
      let lastStart = 0
      for (const { tag, body: el } of children(mm[2])) {
        if (tag === 'attributes') {
          divisions = num(el, 'divisions', divisions)
          beats = num(el, 'beats', beats)
          beatType = num(el, 'beat-type', beatType)
          if (firstPart && measureIndex === 0) {
            out.fifths = num(el, 'fifths', out.fifths)
            out.mode = text(el, 'mode') ?? out.mode
            out.beats = beats
            out.beatType = beatType
          }
        } else if (tag === 'direction' || tag === 'sound') {
          const t = el.match(/<sound[^>]*tempo="([\d.]+)"/)?.[1] ?? text(el, 'per-minute')
          if (out.tempo === null && t) out.tempo = Number(t)
        } else if (tag === 'backup') cursor -= num(el, 'duration', 0)
        else if (tag === 'forward') {
          cursor += num(el, 'duration', 0)
          reached = Math.max(reached, cursor)
        } else if (tag === 'harmony' && firstPart) {
          const step = text(el, 'root-step')
          if (!step) continue
          const alter = num(el, 'root-alter', 0)
          const kindTag = el.match(/<kind([^>]*)>([^<]*)<\/kind>/)
          const kind = XML_KIND[kindTag?.[2]?.trim()] ?? 'maj'
          const offset = num(el, 'offset', 0)
          const root = (((STEP[step] + alter) % 12) + 12) % 12
          out.harmonies.push({ start: measureStart + (cursor + offset) / divisions, root, kind })
        } else if (tag === 'note') {
          if (/<grace[\s/>]/.test(el) || /<cue[\s/>]/.test(el)) continue
          const chord = /<chord\s*\/>/.test(el)
          const duration = num(el, 'duration', 0)
          const start = chord ? lastStart : cursor
          if (!chord) {
            lastStart = cursor
            cursor += duration
            reached = Math.max(reached, cursor)
          }
          const voice = text(el, 'voice') ?? '1'
          const s = measureStart + start / divisions
          const e = s + duration / divisions
          if (/<rest[\s/>]/.test(el)) {
            part.rests.push({ start: s, end: e, voice, measure: measureIndex })
            continue
          }
          const step = text(el, 'step')
          if (!step) continue
          const midi = 12 * (num(el, 'octave') + 1) + STEP[step] + num(el, 'alter', 0)
          const ties = [...el.matchAll(/<tie\s+type="(start|stop)"/g)].map((t) => t[1])
          const key = `${voice}:${midi}`
          const lyric = text(el, 'text')
          const syllabic = lyric ? text(el, 'syllabic') : null
          if (ties.includes('stop') && open.has(key)) {
            const held = open.get(key)
            held.end = e
            if (!ties.includes('start')) open.delete(key)
            continue
          }
          const note = { start: s, end: e, midi, voice, ...(lyric ? { lyric } : {}), ...(syllabic ? { syllabic } : {}) }
          part.notes.push(note)
          if (ties.includes('start')) open.set(key, note)
        }
      }
      const nominal = (beats * 4) / beatType
      const implicit = /implicit="yes"/.test(mm[1])
      // An implicit (pickup) measure is as long as what's in it; others as their time signature.
      const length = implicit ? reached / divisions : Math.max(nominal, reached / divisions)
      if (!implicit && Math.abs(reached / divisions - nominal) > 1e-6) part.badMeasures += 1
      if (firstPart) out.measures.push({ number, start: measureStart, length, beats, beatType })
      measureStart += length
      measureIndex += 1
      part.measures += 1
    }
    part.notes.sort((a, b) => a.start - b.start || b.midi - a.midi)
    out.parts.push(part)
    firstPart = false
  }
  return out
}
