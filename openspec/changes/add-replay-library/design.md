# Design

## Context

A recorded vocal attempt (`RecordPanel`) already has everything a replay library needs, in one clock:

- the pitch trace, stamped in score seconds (`useMicPitch` with `scoreClock.js`), so it lines up at any tempo;
- the practised line with bar positions (`melodyLine`, `scoreModel.measureTimes`);
- a compressed recording of the take (`MediaRecorder`, webm/opus in Chrome and Firefox).

What it lacked was a model of the attempt that survives a second take. The panel held one take's samples and re-derived everything from them, so a new take replaced the old one. Motivation is in proposal.md.

How far "Sing from bar N" went before this change:

- **Scoring.** Only notes from the start point on were judged, but the list was filtered before `melodyLine` numbered it, so the green and red marks landed on the wrong notes.
- **Early Stop.** Every note after the stop was judged with no samples, so it turned red.
- **Recording.** The blob held only that take, starting with the count-in, with nothing tying audio time to score time.
- **A second take.** It cleared the trace, the marks, the result and the recording of the first.

## Goals / Non-Goals

- **Goal:** one data model (attempt, take, spot) that makes "merge a partial take" and "which spots are fixed" pure functions, testable in Node.
- **Goal:** per-spot audio that is right to within a few tens of milliseconds, with no server and no schema change.
- **Non-Goal:** saving the library across visits, or one stitched recording (see Persistence and Open Questions).
- **Non-Goal:** judging timing (early / late), or anything for guitar.

## Decisions

### 1. The attempt is per-note verdicts plus a trace, built from takes

```
attempt = { samples, verdicts, takes, revision }
verdicts[noteIndex] = { kind, cents, spread, frames, take }
take = { id, from, to, judged, blob, anchors }
```

- `kind` is `ok`, `missed`, `flat`, `sharp` or `unsteady`. `cents` is the median distance from the note over the frames that were on it (octave folded); `spread` is the mean absolute deviation around that median.
- `verdicts` is keyed by the note's index in `scoreModel.notes`, the same index `markNote` takes. A note with no entry has not been sung yet.
- `take` records which stretch of the score it covered and carries its own recording.

Rationale: verdicts have to be stored, not re-derived from the merged trace. A note at the edge of a retake would otherwise be judged on frames from two different takes.

### 2. Judging one note

- **Sung or missed** follows the Trouble spots rule (`createTroubleTracker`): at least 3 frames within 100¢, in the note's span widened by 0.2 s each side.
- **One addition:** a note of 0.15 s or longer must have at least one such frame inside its own span. Without this, the grace lets a semitone neighbour pass for the note itself, sung 100¢ off. A silent note between two sung ones then reads "sharp", not "missed". Trouble spots mode and the shared-attempt view still use the plain rule, so in that one case they can show a note as sung that the library shows as missed.
- **Flat / sharp:** median more than 30¢ from the note. The live trace's "in tune" is 50¢ per frame; a whole note averaging 30¢ off is audibly out.
- **Unsteady:** mean absolute deviation over 30¢, with at least 8 frames. A ±30¢ vibrato has a deviation near 19¢ and passes.

These thresholds are defaults in `DEFAULT_JUDGING`. They are tuned on synthetic input only (tasks 1.6).

### 3. A spot is a fixed range of bars

```
spot = { id, firstBar, lastBar, from, to, label, noteIndices, problems,
         kind, severity, level, detail, status, baseline, tries }
```

- **Derivation.** Problem notes are mapped to bars. Runs of adjoining bars become one spot, split at four bars. `from` and `to` are the bar lines around it, in score seconds.
- **`kind`** is the commonest problem in the spot (ties: missed, flat, sharp, unsteady).
- **`severity`** is the mean note severity over every note in the range: missed 1, flat or sharp `|cents| / 100`, unsteady 0.4. `level` is high from 0.5, medium from 0.2.
- **`detail`** is the wording: `flat on the held G4 (−38¢)` for one note, `3 notes missed` or `2 flat, 1 missed` for several. "Held" means at least 1.75 times the line's median note length.
- **`status`.** `open`; `improved` when severity is below `baseline.severity`; `resolved` when no problem is left. A take that breaks it again reopens it.
- **`baseline`** keeps how the spot was first found, so a resolved row can still say what it was.

Rationale for bar lines: singers name places by bar, the count-in is one bar, and a loop that starts on a downbeat can be sung along with.

Rationale for fixed ranges: once a spot exists its range never changes, so the list does not reshuffle while the singer works through it. After a take, existing spots are re-measured, and only problems outside all of them make new spots.

### 4. Takes are segmented by what they reached, and merged by range

A take covers `[from, to)`:

- `from` is the start point (`playback.start`);
- `to` is the range end, or the end of the song, or where Stop was pressed if that came more than 0.5 s earlier.

A note is covered when it starts at or after `from` and at least half of it lies before `to`.

Merging (`mergeTake`):

- covered notes get a new verdict from the take's own samples;
- every other verdict is kept;
- the trace keeps its old samples outside `[from, to)` and takes the new ones inside;
- a take that no longer owns any verdict is dropped, which frees its recording.

A take from the very beginning with no range end starts a new attempt. Any other take merges into the attempt on screen, if there is one.

### 5. Range playback lives in `useMidiPlayback`, as one argument

`setStart(time, until)` sets a range. Notes starting at or after `until` do not sound, and playback stops 0.25 s past it, returning to `time`.

Stopping from outside the hook (watching the score clock) was considered and rejected. The clock runs one look-ahead (about 0.1 s) ahead of the sound, so by the time an outside watcher sees the end, the next bar's first note has been handed to the synth and rings for its full length.

The 0.25 s tail is deliberate: it lets the last note's release sound, and lets the microphone hear the singer finish it.

`play({ countIn: true })` forces the one-bar count-in for a partial take. Mid-song there is nothing to come in on, even if the singer has the count-in switched off.

Looping is not in the hook. `RecordPanel` plays the range again when it ends by itself. With the count-in on, each round is counted in.

### 6. Per-spot audio: decode the take, play a slice

The recording is whatever `MediaRecorder` produces: webm/opus where supported, the browser's default otherwise (mp4/AAC on Safari).

- **Cutting the file is not feasible.** Only the first chunk carries the header, and the file has no seek index, so a byte range is not a playable file. Seeking an `<audio>` element in such a file is unreliable for the same reason.
- **Decoding it is.** `decodeAudioData` turns the whole take into PCM, and `AudioBufferSourceNode.start(when, offset, duration)` plays a passage to the sample (`practice/takeAudio.js`). A 3-minute take is about 35 MB of PCM while it is held; it is decoded on first use and freed with the take.
- **Finding the passage** needs the one thing the recording did not have: its relation to score time. `useMicPitch` now notes `[recordingSeconds, scoreSeconds]` every 100 ms while the transport runs. `recordingTimeFor` interpolates between these anchors, which accounts for the count-in at the front, a slowed tempo and a pause.
- **Accuracy.** The anchor's zero is `MediaRecorder`'s start event, so the error is the recorder's start latency, a few tens of milliseconds. The slice is padded 0.15 s before and 0.3 s after, with 20 ms fades.

No different capture approach is needed. A sample-accurate one (an AudioWorklet writing PCM) would only be worth it for stitching takes into one file.

"My take" plays from the take that judged most of the spot's notes, so after a retake it plays the retake.

### 7. Persistence: session only, no migration

What exists on this branch: `shared_attempt` stores the pitch trace, the accuracy and optionally one recording file. `ShareAttempt` writes a row once, when an attempt appears. (The practice-sessions tables with the recording budget are on another branch and are not assumed here.)

First version:

- The attempt, its takes and its spots live in `RecordPanel` state. They go when the singer leaves the song, changes part or reloads.
- The saved row is still written once per attempt, from the first take. Retakes are not saved, and the panel says so once there is a retake.
- The download and "Include my recording" are the first take.

Rationale: spots are a pure function of trace and score, so any saved trace can already be turned back into spots later with no new column. What cannot be recovered is the audio of retakes and the anchors, and those are the storage-cost question.

### 8. UI

- The library sits under the result line in Listen mode, one row per spot: a colour dot (red missed, amber off pitch, green tick fixed), the bars, the detail, and four actions.
  - **Hear it** plays the reference for those bars.
  - **My take** plays the singer's own recording of them.
  - **Loop** repeats the reference until stopped.
  - **Re-record** counts in, records those bars and stops.
- Clicking the row selects the spot: the score scrolls there, the start label reads `Bars 12–14`, and the main button reads `Sing bars 12–14`.
- The result line counts `sung of judged`, then missed, off pitch, and "not sung yet".
- While a retake is recorded, the old trace and marks are taken off just those bars.

## Risks / Trade-offs

- **Thresholds are untested on real voices** → defaults are in one object; tasks 1.6 is the check. Too strict and every held note is a spot.
- **Speakers, not headphones** → the mic hears the reference, which is in tune, so missed notes can pass. This is the existing caveat for every mic mode; "My take" will also contain the backing.
- **Memory** → every surviving take holds its blob, and decoded PCM while played. Takes are dropped when fully re-sung; a long session of small retakes on a long song could still hold tens of MB.
- **Two rules for "sung"** (Decision 2) → rare, and the library's is the stricter. Moving `createTroubleTracker` to the same rule would align them; it was left alone here because Trouble spots mode and shared attempts depend on it.
- **Safari** → untested (tasks 1.7). If `decodeAudioData` rejects the take, "My take" shows an error and everything else still works.

## Open Questions

- **Should retakes be saved?** Options: (a) as now, the first take only; (b) a new `shared_attempt` row per retake, with no schema change but one Home entry per retake; (c) an update of the saved row's trace and accuracy, which needs an update policy and decides what a shared link shows after a fix.
- **Should spots persist across visits?** They can be re-derived from a saved trace for free, without audio. Keeping status history ("fixed on the third visit") needs a table.
- **Should per-spot audio be kept?** Only the spots' slices, not whole takes, would be a few hundred KB per attempt. It needs re-encoding in the browser and counts against whatever recording budget applies.
- **Should a fixed spot leave the list** after a while, or stay for the visit as it does now?
- **Should Trouble spots mode feed the library?** It marks misses live but records nothing, so it could list spots and offer Hear it / Loop, not My take.
