# Tasks

Ordered by dependency:
1. the pure module;
2. the two small hook additions;
3. the panel and the list;
4. checks.

(M) is must and (S) is should.

## 1. scoring-engine

- [x] 1.1 (M) `practice/replayLibrary.js`: `judgeNote`, `mergeTake`, `updateSpots`, `takeForSpot`, `recordingTimeFor` / `recordingSlice`, `summarize`.

  Verified by: `app/tests/replayLibrary.test.js` (25 tests).
- [x] 1.2 (M) `useMidiPlayback`: `setStart(time, until)` silences notes from `until` on and stops 0.25 s past it; `end` is returned; `play({ countIn: true })`.

  Verified by: headless Chrome on Ode to Joy. "Hear it" on Bars 3–4 ran the clock from 4.00 to 8.25 and came back to 4.00.
- [x] 1.3 (M) `useMicPitch.getAnchors()`: `[recordingSeconds, scoreSeconds]` every 100 ms while the transport runs.

  Verified by: headless Chrome. Bar 7 (score 12–14 s) of a take with a 2 s count-in was played from 13.89 s of the recording for 2.45 s.
- [x] 1.4 (M) `RecordPanel`: takes are merged; a partial take counts in, stops at its range end and re-judges only its notes; an early Stop leaves the rest unjudged; amber marks for off-pitch notes.

  Verified by: headless Chrome with an oscillator as the singer:
  - a full take silent in bars 3–4 and 42¢ flat in bar 7 gave 7 missed, 4 flat, and spots "Bars 3–4" and "Bar 7";
  - re-recording Bars 3–4 took 6.5 s, gave 30 of 30 sung, and left Bar 7 open;
  - Stop at 6.2 s judged 12 notes and showed "18 not sung yet";
  - a click on a note in bar 6, then "Sing from bar 6", added 11 notes to those 12.
- [x] 1.5 (M) `ReplayLibrary.jsx`: the list, with Hear it, My take, Loop, Re-record and the fixed state.

  Verified by: the same run. My take decoded the webm/opus take and played; Loop went round until stopped; the fixed spot read "Fixed ~~7 notes missed~~".
- [ ] 1.6 (S) A real voice through a real microphone, with headphones and without.

  Verified by: a written note on whether the 30¢ and unsteady thresholds flag too much or too little.
- [ ] 1.7 (S) iPhone Safari: `decodeAudioData` on Safari's own recording format (mp4/AAC), and the take player's second `AudioContext`.

  Verified by: a written note in `tests/audio/README.md`.

## 2. Integration

- [ ] 2.1 (M) `npm run ci` passes.

  Verified by: the command exits 0 locally and in GitHub Actions.
- [ ] 2.2 (S) Decide the open questions in design.md (saving retakes, keeping audio) before any schema work.
