/**
 * Derive everything playback needs from the score OSMD actually rendered,
 * by walking its cursor iterator once (hidden) and resetting it.
 *
 * Because the cursor steps through exactly these timestamps later, audio,
 * cursor highlighting, and any pitch scoring share one clock — no matter
 * whether the file arrived as MIDI, MusicXML, or MXL. Repeats are expanded
 * (enrolled timestamps) and tempo changes are honoured per step.
 */

import { beatsFromMeasures } from '../../../audio/metronome/beats.js'

/** OSMD octave 1 == scientific octave 4 (middle C = C4 = MIDI 60). */
export function osmdPitchToMidi(pitch) {
  return (pitch.Octave + 4) * 12 + pitch.FundamentalNote + (pitch.AccidentalHalfTones ?? 0)
}

export function midiToFrequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12)
}

function secondsPerWholeNote(bpm) {
  return 240 / bpm
}

/**
 * Pass `sourceNotes: []` to also collect each entry's OSMD Note at the same
 * index as `notes`, for callers that need to find it on screen again (kept
 * out of the model so the model stays plain data).
 */
export function extractScoreModel(osmd, { sourceNotes } = {}) {
  const cursor = osmd.cursor
  const instruments = osmd.Sheet.Instruments
  const defaultBpm = osmd.Sheet.DefaultStartTempoInBpm || 120

  cursor.hide() // hidden cursors skip DOM work, so the walk is cheap
  cursor.reset()
  const iterator = cursor.iterator

  const cursorTimestamps = []
  const notes = []
  const measures = [] // one per enrolled measure, for the metronome's beat grid
  const byOsmdNote = new Map() // OSMD Note -> our note, for tie continuation
  let seconds = 0
  let prevTimestamp = null
  let prevBpm = defaultBpm
  let measureStart = null

  while (!iterator.EndReached) {
    const step = cursorTimestamps.length
    const timestamp = iterator.CurrentEnrolledTimestamp.RealValue
    const bpm = iterator.CurrentBpm > 0 ? iterator.CurrentBpm : defaultBpm
    if (prevTimestamp !== null) seconds += (timestamp - prevTimestamp) * secondsPerWholeNote(prevBpm)
    cursorTimestamps.push(seconds)

    // A new measure starts whenever the enrolled time of the current one's
    // start changes (repeats included, since enrolled time keeps growing).
    const measure = iterator.CurrentMeasure
    const relative = iterator.CurrentRelativeInMeasureTimestamp?.RealValue ?? 0
    if (measure && (measureStart === null || Math.abs(timestamp - relative - measureStart) > 1e-9)) {
      measureStart = timestamp - relative
      const signature = measure.ActiveTimeSignature
      measures.push({
        time: seconds - relative * secondsPerWholeNote(bpm),
        length: measure.Duration?.RealValue ?? 0, // shorter than the signature in a pickup bar
        numerator: signature?.Numerator ?? 4,
        denominator: signature?.Denominator ?? 4,
        bpm,
      })
    }

    for (const voiceEntry of iterator.CurrentVoiceEntries) {
      if (voiceEntry.IsGrace) continue
      const instrument = voiceEntry.ParentVoice?.Parent
      const partIndex = Math.max(0, instruments.indexOf(instrument))
      for (const note of voiceEntry.Notes) {
        if (note.isRest() || !note.Pitch) continue
        const duration = note.Length.RealValue * secondsPerWholeNote(bpm)
        const tie = note.NoteTie
        if (tie && tie.StartNote !== note) {
          const start = byOsmdNote.get(tie.StartNote)
          if (start) {
            start.duration = seconds + duration - start.time
            continue
          }
        }
        const midi = osmdPitchToMidi(note.Pitch)
        const entry = {
          partIndex,
          partName: instrument?.Name ?? `Part ${partIndex + 1}`,
          midi,
          frequency: midiToFrequency(midi),
          time: seconds,
          duration,
          step, // cursor position (index into cursorTimestamps) where this note starts
        }
        byOsmdNote.set(note, entry)
        notes.push(entry)
        sourceNotes?.push(note)
      }
    }

    prevTimestamp = timestamp
    prevBpm = bpm
    cursor.next()
  }
  cursor.reset()

  const duration = notes.reduce((max, n) => Math.max(max, n.time + n.duration), 0)
  const playbackSchedule = notes.map((n) => ({ time: n.time, pitches: [n.frequency], duration: n.duration }))

  return {
    notes,
    playbackSchedule,
    cursorTimestamps,
    beats: beatsFromMeasures(measures),
    measureTimes: measures.map((m) => m.time), // when each bar starts, for "bar N" labels
    startBpm: measures[0]?.bpm ?? defaultBpm, // the written tempo at the start, for the tempo readout
    duration,
    bpm: cursorTimestamps.length ? (iterator.CurrentBpm > 0 ? prevBpm : defaultBpm) : defaultBpm,
    partNames: instruments.map((i) => i.Name),
    // The MusicXML part id of each rendered part (partIndex -> id), matching listParts() /
    // PartTabs, so a click on the score can name the part however the parts are arranged.
    partIds: instruments.map((i) => i.IdString ?? null),
  }
}

/** The 1-based bar a score time falls in (counting a pickup bar as bar 1). */
export function barAt(measureTimes, time) {
  let bar = 1
  measureTimes.forEach((start, i) => {
    if (start <= time + 1e-6) bar = i + 1
  })
  return bar
}
