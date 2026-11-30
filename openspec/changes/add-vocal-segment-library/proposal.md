# Practise from any bar, and keep a library of trouble spots (Vocal)

## Why

Singers who tried vocal practice liked it. They asked for two things:

1. Play and record from **any segment** of a song, not only from the top or a preset passage.
2. A **library of their problem sections** that they can come back to.

The M5/M6 brief asks each team to work on the biggest obstacle to real-world use. For vocal practice, this is it: today a singer cannot keep working on the bars they got wrong.

## What main could and could not do (gap analysis, harmonic/main at 7a6f585)

**(1) Start from anywhere**

| Question | Main today |
|---|---|
| Play from an arbitrary bar? | **Partly.** PRs #81–#83 added a "Practice passage" with First bar and Last bar dropdowns (`VocalPassagePicker`). Play then covers those bars. The dropdowns are unstyled and sit below the player. The score prints a bar number on every other bar only, so finding bar 7 meant counting. You could not pick a bar on the score itself. The seek slider can start anywhere, but not at a bar. |
| Record from an arbitrary bar? | **Partly.** With a passage set, Sing records only the passage. With no passage set, a take always starts from the top: `startAttempt` calls `playback.stop()`, which rewinds. |
| Count-in when starting mid-song? | **No.** There is a count-in only when the metronome's count-in is switched on in Settings. |
| Is a take scored only over the bars sung? | **Yes, with leaks.** `RecordPanel` judges only the passage's notes and leaves the other verdicts null. But a passage take still (a) recorded its stars as the **song's** best stars (`recordStars('song:<title>')`), so two good bars earned the song card 3 stars, and (b) counted as the song's **best score** in Practice sessions (`groupSessionsBySong`, `sessionSummary`). The attempt row did not say which bars it covered. |
| Loop a selection? | **Yes.** The "Repeat in Listen" checkbox. |
| Keyboard? | **No** shortcuts. |

**(2) Library of problem sections**

| Question | Main today |
|---|---|
| Are trouble spots computed per take? | **Yes.** After a Listen take, `summarizeTake` lists up to three spots ("Bars 9–12 · flat") under "Go back to", each with Loop it. In Trouble spots mode, missed notes turn red live. |
| Are they kept? | **No, they are thrown away.** The take card is cleared by the next take, a part change or a mode change. Trouble-spots marks are cleared when you leave the mode, and a run is charted only when sung from the top. When you are signed in, the attempt's verdicts and pitch trace are saved, and Practice sessions can rebuild "Bars 9–12 · flat" for that one attempt. Nothing collects spots, follows them across takes, or opens a song at one. |
| Saved sections? | **Guitar only.** Guitar has named saved passages, kept on the device and scoped to Guitar. Vocal has none. |
| Cross-song view? | **No.** Practice sessions lists sittings and attempt scores per song (signed in only). Nothing lists sections across songs, or says which ones need work. |

## What Changes

- **Pick bars on the score (ui).** Tap a bar to select it, tap a second bar to make a range, and tap the same bar again to clear it. Shift-click and mouse drag also work.
  - The selection is shaded on the score and named ("Bars 5–8").
  - Every bar now shows its number.
  - The selection **is** the existing practice passage (`{ first, last, loop }`). The dropdowns, saved sections and trouble spots all set the same state.
- **Play / Sing from the selection (ui, scoring-engine).** The dock's buttons read "Play bars 5–8" and "Sing bars 5–8".
  - Starting from a selection always counts in one bar, even with the metronome's count-in off.
  - A passage take is scored over its bars only, as before. It no longer gives the song card stars, and Practice sessions no longer counts it as the song's best. Its attempt row says "Bars 5–8 only".
- **Passage strip (ui).** One strip between the score and the player shows the selected bars, the From/To lists, Loop, To end, Save, and Clear. Keys: Space plays or pauses, R starts or stops a take, Esc clears the selection. They do nothing while typing in a field, in a dialog, or when Space belongs to a focused button.
- **Practice library (progress-tracking, ui).**
  - Each trouble spot on the take card gets **Save**, plus **Save all**. A saved spot is named from what the take heard, for example "Bars 12–16 · Tenor 1 · flat on A4". Any selection can also be saved by hand.
  - A library view (Songs → Practice library, or the song's ⋯ menu) lists every saved section across songs. Each row shows song, part, bars, last and best score, number of tries, and a trend line. The worst sections come first.
  - Tapping a row opens that song on its part, in Listen, with the bars selected and on repeat.
  - Each later take of exactly those bars adds its score. A section sung at 90% or better three times can be marked **mastered**. It stays in the list, below the others. The empty library explains how sections get there.
- **Storage.** Signed in, sections are kept on the account in the new `practice_section` table (migration 0029, owner-only RLS like 0014/0015), with a copy in the browser. Signed out, they are kept in localStorage. Guest sections move to the account on the first sign-in.
- **Small usability fixes** found by walking the flow as a new singer. design.md lists each one with before and after.

## Capabilities

### Modified Capabilities

- `ui`: picking bars on the score, the passage strip, keyboard shortcuts, the take card's Save, and the library view.
- `scoring-engine`: a passage take is scored and recorded as a passage, never as the song.
- `progress-tracking`: saved practice sections with per-section history and mastery, on the account or on the device.

## Impact

- **New:** `app/src/tabs/vocal/practice/barSelection.js`, `app/src/tabs/shared/{sectionLibrary,sectionStore,useSectionLibrary}.js`, `app/src/ui/PracticeSectionLibrary.{jsx,css}`, `app/src/tabs/vocal/components/SavedSectionChips.jsx`, `src/lib/practiceSections.ts`, `supabase/migrations/0029_practice_sections.sql`, and tests.
- **Changed:** `VocalTab.jsx`, `SheetMusicViewer`, `VocalPassagePicker` (now the passage strip), `RecordPanel`, `TakeSummary`, `PlaybackControls` (optional `rangeLabel`), `useMidiPlayback` (`play({ countIn })`, plus a stale-closure fix in `seek`), `scoreModel` (bars carry `sourceIndex`), `takeSummary` (spots carry `total`, `hit`, `worstNote`), `practiceSession` (`isPassageAttempt`), `SessionAttempts`, and `PracticeSessions`.
- **Schema:** one new owner-only table. No change to existing tables. No new dependencies.
- **Process note:** `CLAUDE.md` and `scripts/gate.sh` scope the unattended loop to Guitar and forbid migrations. This is a human-directed Vocal change, so gate step 5 (scope) and step 4 (migrations) fail by design. CI (`.github/workflows/ci.yml`) is the bar it meets.

## Non-goals

- Guitar adopting the library. The data model and the library view are instrument-neutral, so Guitar can adopt them later. Guitar keeps its own device-only saved passages for now.
- Updating a section from a full-song take that happens to cover it. Only takes of exactly the section's bars count, so its trend measures focused practice.
- Partial-bar selections, or renaming sections.
- Changing the redesign from 82dc121.
