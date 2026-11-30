## 1. Start from anywhere

- [x] 1.1 Record each bar's printed measure in the score model (`sourceIndex`) and hit-test clicks against OSMD's measure boxes (`barAtX`).
- [x] 1.2 Tap, Shift-click and mouse-drag selection on the score (`tapBar`, `dragBars`), written into the existing passage. Shade and label the selection on the score. Number every bar.
- [x] 1.3 Passage strip: state, From/To lists (with Pickup), Loop, To end, Save, Clear.
- [x] 1.4 Play and Sing name the bars and count in one bar from a selection (`play({ countIn })`). Fix the stale passage bounds in `seek`.
- [x] 1.5 Keyboard: Space, R and Esc, never while typing or in a dialog.
- [x] 1.6 A passage take is scored over its bars only (`judgePassage`), gives no song stars, is left out of song and session best, and is labelled in history.

## 2. Practice library

- [x] 2.1 Pure library logic: naming, practice history, stats, mastery and sort (`sectionLibrary.js`). Spots carry `total`, `hit` and `worstNote`.
- [x] 2.2 Migration 0029 `practice_section` with owner-only RLS, and `src/lib/practiceSections.ts`. Tested on the local stack.
- [x] 2.3 Store: localStorage signed out, account plus device copy signed in, guest sections moved on sign-in, offline fallback (`sectionStore.js`, `useSectionLibrary.js`).
- [x] 2.4 Save a spot with one tap (and Save all) on the take card. Save any selection by hand.
- [x] 2.5 Library view across songs, worst first, with last, best, tries and trend. Mark mastered or move back to work on. Remove after confirming. Empty state.
- [x] 2.6 Open a section: its song, part and bars on repeat in Listen. Show the song's saved sections as chips.
- [x] 2.7 A take of exactly a saved section's bars updates its stats.

## 3. Verification

- [x] 3.1 Unit tests: `barSelection`, `sectionLibrary`, `sectionStore`, `segmentLibraryUi`, plus additions to `takeSummary` and `practiceSession`. Backend `practiceSections` tests against the local stack.
- [x] 3.2 Browser E2E (Playwright, fake singing microphone), signed out and signed in on the local stack: select → play → record → result → save spot → library → jump in → stats update → reload persists. Guest sections moved to the account.
- [ ] 3.3 On a phone with a real voice: select bars, sing and save a spot, and come back to it from the library.
- [ ] 3.4 Apply 0029 to the live project only through CI on merge (never by hand).
