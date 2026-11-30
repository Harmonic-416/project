# Add Replay Library and Record From a Spot

## Why

After a recorded attempt (F14) the singer sees which notes were missed, but the only ways to work on them are to replay the whole song or sing the whole song again. Two things were missing:

- **Going back over just the bad passages.** Nothing grouped the missed notes into passages, nothing noticed notes that were sung but flat, sharp or unsteady, and nothing played a passage back, either the reference or the singer's own take of it.
- **Recording from a spot.** "Sing from bar N" existed, but a second take threw the first away, it could not stop at the end of a passage, and it had three faults found while reading it:
  - the marks landed on the wrong notes, because the notes were filtered before `melodyLine` numbered them;
  - pressing Stop early marked every remaining note of the song as missed;
  - the recording of a partial take could not be lined up with the score, because it starts with the count-in.

## What Changes

- **Replay library (scoring-engine, added; extends F14).** Under a recorded attempt, the passages that went badly are listed as spots, for example `Bars 12–14 · flat on the held G4 (−38¢)`.
  - A note is a problem when it was missed, or sung with a median pitch more than 30¢ flat or sharp, or sung unsteadily.
  - Problem notes in adjoining bars form one spot of at most four bars, bounded by bar lines.
  - Each spot offers: hear the passage, hear my own take of it, loop it, and re-record it.
  - A spot is `open`, then `improved`, then `resolved` as later takes fix it. A resolved spot stays in the list, ticked, with what it was.
- **Record from a spot (scoring-engine, added).** A take can start at a clicked note or cover a spot's bars. It counts in, stops by itself at the end of the range, and is merged into the attempt on screen: only the notes it covered are judged again.
  - Notes a take never reached (before its start, or after an early Stop) are not judged, so they are not counted as missed.
  - Recording from the very beginning still starts a new attempt.
- **Off-pitch notes on the score.** Notes sung flat, sharp or unsteady are amber; sung notes stay green and missed notes red.
- **Playback range (notation-rendering, small addition).** `useMidiPlayback`'s `setStart(time, until)` plays a range and stops just past its end; `play({ countIn: true })` forces the count-in.
- **Recording clock.** `useMicPitch` notes where the recording and the score clock meet (`getAnchors()`), so a passage can be found in the audio whatever the count-in, tempo or pauses.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `scoring-engine`: two added requirements (replay library; record from a spot), both extending the post-run analysis of F14.

## Impact

- **New code:**
  - `app/src/tabs/vocal/practice/replayLibrary.js` (pure) and `app/tests/replayLibrary.test.js`.
  - `app/src/tabs/vocal/practice/takeAudio.js` (plays a slice of a recorded take).
  - `app/src/tabs/vocal/components/ReplayLibrary.jsx` and `.css`.
- **Changed code:**
  - `RecordPanel.jsx`: takes, merging, the library's actions.
  - `useMidiPlayback.js`: `setStart(time, until)`, `end`, `play({ countIn })`.
  - `useMicPitch.js`: `getAnchors()`.
  - `VocalTab.jsx`: the start label reads `Bars 12–14` for a range.
  - `PracticeModes.css`, `RecordPanel.css`: the amber note, a hint line.
- **No new dependencies. No schema change, no new storage.** Takes and spots live in memory for the visit.

## Non-goals

- **Saving the library or the retakes.** The saved attempt is still written once, from the first take. See design.md, Persistence, and the open questions.
- **One stitched recording.** Each take keeps its own audio; the download and the shared recording are the first take.
- **Guitar.** Guitar runs have no per-note pitch trace of this kind.
- **Trouble spots mode.** It keeps its live red marks; it does not record, so it has nothing to replay.
- **Timing (early / late) as a kind of spot.** Only pitch and missed notes are judged.
