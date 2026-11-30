## Why

The Vocal score's playback indicator was OSMD's green box, stepped once per note onset. It stood still through long notes and then jumped, which singers described as choppy. MuseScore's thin, continuously moving line is the familiar model.

## What Changes

- Replace the stepping cursor with a 1–2 px line across every staff of the current system, gliding between the rendered cursor stops at the music's pace.
- Drive it every animation frame from the audible Transport position (one transport clock), so tempo, pause, seek, loop wrap and count-in need no separate handling and the line cannot drift.
- Page the score view to keep the line readable, yield to the reader's own scrolling, and step once a beat under `prefers-reduced-motion`.
- Keep the old per-note highlight as an optional, quieter cue: the singer's sounding note takes the line's colour (Song settings, "While it plays").

## Capabilities

### Modified Capabilities

- `notation-rendering`: the playback position indicator on the rendered score.

## Impact

Vocal score viewer (`SheetMusicViewer.jsx`, new `scorePlayhead.js`, `playheadMap.js`), `useMidiPlayback.js`, `scoreClock.js`, a Song settings row. Rehearsal playback (`RehearsalScore.jsx`) keeps stepping by cursor stop, now with a short slide. Guitar's alphaTab cursor is unchanged.
