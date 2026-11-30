# Tasks

(M) is must and (S) is should.

## 1. Arranging (on the device)

- [x] 1.1 (M) `separateSource` in `separate.js`: any htdemucs_6s source; `separateGuitar` a wrapper.
- [x] 1.2 (M) `scoreXml.js` `partXml`: `clef` and `fifths` options; flats in flat keys. Verified by: `app/tests/arrange.test.js`.
- [x] 1.3 (M) Pure `arrange.js`: lead line, transposition to the part's range, key estimate, harmony segments, Viterbi voicing, the MusicXML score (TTBB, SATB, TB). Verified by: `app/tests/arrange.test.js` (ranges, chord tones, no crossing, complete chords, keys).
- [x] 1.4 (M) `pipeline.js`: `arrangeFile` (browser) over a shared `arrangeAudio` core the worker also runs.
- [x] 1.5 (M) `youtube.js`: link parsing and oEmbed. Verified by: `app/tests/youtube.test.js`.
- [x] 1.6 (M) `ArrangePanel.jsx` and the Vocal tab's arrange view; the result opens as a song, is kept under My files, and says what the arranger did.

## 2. From a link (team only)

- [x] 2.1 (M) Migration 0011: `arranger_access`, `arrangement_job` (owner-only RLS, users write only what to arrange), limits trigger, `claim_arrangement_job` (service role), private `arrangements` bucket. Verified by: `tests/backend/arrangements.test.ts` on a local stack.
- [x] 2.2 (M) `src/lib/arrangements.ts`: queue, poll, list, download, delete.
- [x] 2.3 (M) `worker/arranger/`: yt-dlp + ffmpeg, the app's models in Node (ONNX Runtime; TensorFlow.js on WebAssembly), job loop with progress, audio deleted after each job; `setup.sh`, `run.sh`.
- [x] 2.4 (M) The panel's "Arrange from this link", progress, and recent jobs.
- [x] 2.5 (M) Lyrics on the server path: Whisper word timestamps + LRCLIB published lyrics (`worker/arranger/lyrics.js`), aligned, syllabified and placed under the notes (`arrange/lyrics.js`), `<lyric>` in `scoreXml.js`. Verified by: `app/tests/lyrics.test.js`, `arrange.test.js`; on the VM, 162 of 205 published words placed on the test song.
- [x] 2.6 (M) Apply 0011 to the shared project, add the team to `arranger_access`, start the worker against it (eduardo-vm, 2026-10-19; first production job done in 192 s with published lyrics).

## 3. Separation front end, texture backing, lyrics-first solo (opt-in)

- [x] 3.1 (M) Score fix: chord symbols drawn on their own beat (`scoreXml.js` splits a held note or rest at a chord change). Verified by: `app/tests/scoreXml.test.js`.
- [x] 3.2 (M) Texture backing (`texture.js`, `bassLine.js`, `uppers.js`, `patterns.js`) behind arrangeSong's `texture` (default off). Verified by: `app/tests/arrangeTexture.test.js`, `arrange.test.js`.
- [x] 3.3 (M) Separation front end (`separateSources`, `pitch.js`, bass-stem root) behind arrangeAudio's `frontEnd` (default `'classic'`). Verified by: `app/tests/arrangePipeline.test.js`, `pitch.test.js`, `separate.test.js`.
- [x] 3.4 (M) Lyrics-first solo (`worker/arranger/lyricsFirst.js`, `forcedAlign.js`, `app/…/arrange/solo.js`) with SANITY bars and a logged fallback. Verified by: `app/tests/solo.test.js`, `arrangePipeline.test.js`; on eduardo-vm end to end (Till There Was You: 23/23 lines aligned).
- [x] 3.5 (M) Worker switches `ARRANGER_FRONT`, `ARRANGER_TEXTURE`, `ARRANGER_SOLO` (all off when unset), models fetched at start-up from pinned revisions; README documents on/off and the MMS CC BY-NC licence.
- [ ] 3.6 (S) Turn the switches on for the shared worker (owner) and watch the first jobs' `summary.solo` / `soloReason`.
- [ ] 3.7 (S) Score the lyrics-first alignment on hand-timed real songs; tune the quiet-entry and fast-passage defects.

## 4. Checks

- [ ] 4.1 (S) Try real songs end to end (solo singer over a band; a cappella) and tune `SINGING` and the voicing costs by ear.
- [ ] 4.2 (S) Add F42 to the specs repo's `2-scope/requirements.md`.
