# Design: practise from any bar, and a practice library

## Decisions

### A selection is the practice passage

Main already has one passage per open song (`{ first, last, loop }` in printed bar numbers, plus `songKey`). PR #83 threads it through Listen, Wait for me, Trouble spots, take review and retry. This change adds no new type. Every way of picking bars writes that same state through one `setPassage`:

- tapping or dragging on the score (`barSelection.js`),
- the From/To lists,
- a saved section's chip,
- a library row.

`vocalPassage()` still turns it into score seconds.

**Tap rules** (`tapBar`) are chosen so they work on a phone, where a drag would fight the strip's sideways scroll:

- The first tap selects a bar.
- A tap on another bar stretches the selection to it.
- A tap on the only selected bar clears it.
- A tap while a range is selected starts a new selection.

Shift-click stretches the range from its first bar. A mouse drag selects the bars it crosses. A touch drag stays a scroll.

**Hit-testing.** `extractScoreModel` now records each enrolled bar's printed measure (`sourceIndex`). `SheetMusicViewer` reads that measure's box from OSMD's layout (`GraphicSheet.MeasureList[i][0].PositionAndShape`), offset by where the SVG sits in the strip. `barAtX` is the pure lookup. The shade and the hover light are absolutely positioned layers inside the scrolling container, the same technique the pitch overlay uses. They are redrawn after every OSMD render, including the auto-resize ones.

### Count-in from a selection

`useMidiPlayback.play({ countIn: true })` counts in one bar on the audio clock even when the metronome's count-in setting is off. It reuses the existing `countIn(beats, from)` path, so the Transport, cursor and judging still read one clock. Play and Sing pass it whenever a passage is selected.

### Passage takes stay passages

`judgePassage()` is the old inline block from `RecordPanel.finishAttempt`, moved into `vocalPassage.js` so it can be tested. It cuts a whole-line judgement down to the passage. Verdicts outside the passage stay `null`, which is the signal history reads:

- `isPassageAttempt()` is true for a voice attempt whose verdicts are part null, part judged. A whole take is always judged to the end (`collect(Infinity)`), so it has no nulls.
- `groupSessionsBySong` and `sessionSummary` take **best** from whole takes only.
- `AttemptRow` labels a passage take "Bars 5–8 only", using the bar map the device remembers (`songBars.js`).
- `RecordPanel` records song stars only for whole takes. A passage take counts toward today's streak only.

The existing `full_run` column was not reused. For vocal it is `Boolean(timing)`, which is also false for whole takes in another key, and it feeds the rehearsal-readiness SQL (0025–0027).

### The library

- **Pure core** (`tabs/shared/sectionLibrary.js`), instrument-neutral per CLAUDE.md invariant 7. A section is song fingerprint, catalog id, title, part id and name, bar range, name, note, source, recent scores, times practised and mastered-at.
  - **Score:** the share of the passage's notes that landed, 0–100. It is the same verdict the staff and the take card's stars use.
  - **Recent scores:** at most 20. `timesPractised` counts every take.
  - **Mastery:** sung at 90% or better on 3 takes. The singer then *chooses* to mark it mastered, as the brief asks. Nothing marks it automatically.
  - **Sort:** unmastered first, worst last score first. A section never sung (saved by hand) leads, because it is the least known. Ties go to the one sung longest ago. Mastered sections come last, most recent first.
- **Naming from a take.** `summarizeTake` spots now carry `total`/`hit` over their bars, which gives a seed score. They also carry `worstNote`: the note furthest off in the spot's direction, or the highest missed note when nothing was heard. The name is `Bars 12–16 · Tenor 1 · flat on A4`. The part is named only on multi-part scores. A spot with nothing heard reads "not heard", with no note named.
- **Saving by hand** right after singing the same bars seeds the section with that take's score, so the new row is not empty.
- **What counts as practice.** Only a take of exactly a saved section's song, part and bars adds a score. A full-song take does not, so the trend measures focused practice. This keeps the rule easy to explain.
- **Storage** (`sectionStore.js`, `useSectionLibrary.js`):
  - Signed out: localStorage key `harmonic.sections.guest`.
  - Signed in: `practice_section` rows (`src/lib/practiceSections.ts`), mirrored to `harmonic.sections.<uid>`. If the account cannot be reached, the library opens from that copy and says so.
  - Guest sections move to the account on the first signed-in load. A passage already on the account is skipped, and a unique-violation from a concurrent load or another tab counts as already moved.
  - Loads are serialised per store, because React runs a mounting effect twice in development. The end-to-end run caught this race.
  - Writes are queued, so two quick taps cannot race.
  - Every storage access is guarded, so the library still works in memory when storage is blocked.
- **Migration 0029.** One table with a unique index on (user, instrument, fingerprint, coalesce(part, ''), first, last). `scores` is a JSON array checked to at most 20 entries. There are four owner-only policies, the same as `practice_run` (0015) and `guitar_progress` (0013). It was tested on a local CLI stack only.
- **The view** is `app/src/ui/PracticeSectionLibrary.jsx`. It is shared presentation and takes plain props. It is reached from Songs → Practice library and from the song's ⋯ menu. The song screen also shows that song's sections as chips under the passage strip.

### Reused from the unmerged replay-library attempt (c3149e3), and dropped

- **Reused as ideas, rewritten against main's passage system:**
  - "Record from a spot". Main's passage already bounds the take.
  - Naming a spot by its worst note ("flat on the held G4"), now `worstNote`.
  - Not judging notes the take never reached. Main's passage judging already does this.
  - Turning a click into a position on the score. Rewritten as `barAtX` over measure boxes, instead of `playheadMap`'s glide map.
- **Dropped:**
  - `mergeTake` (folding a retake into the on-screen attempt). On main, every passage take is its own saved attempt, so merging would rewrite history.
  - `takeAudio.js` and `audition.js` (play back my own take of a spot). Main already shows a review player for passage takes.
  - The 469-line `SheetMusicViewer` and `playheadMap` rewrite (a gliding playhead). Too invasive next to the 82dc121 redesign.
  - The open → improved → resolved spot states. They lived in memory for one visit; persisted section stats plus mastered replace them.
  - Amber "off-pitch" notes at ±30¢. This changes judging thresholds, which are tuned by ear ("Right over fast").
  - `useScoreKeys`. Replaced by a small handler in `VocalTab`.
  - `setStart(time, until)`. Main's passage covers it.

## Usability fixes (found walking the flow as a new singer on Amazing Grace)

| # | Before (harmonic/main) | After |
|---|---|---|
| 1 | "Practice passage" was an unstyled browser fieldset below the player, with tiny selects and a bare "Repeat in Listen" checkbox. Selecting bars lived apart from playing them. | One strip between the score and the player shows what is selected, the From/To lists, Loop, To end, Save and Clear, styled with the theme. |
| 2 | The score printed a bar number on every other bar (OSMD default), so "bar 7" meant counting. | Every bar is numbered (`measureNumberInterval: 1`). Feedback ("Bar 7 · flat") now matches a visible number. |
| 3 | Play, Sing and "Retry passage" looked the same whatever was selected. | The buttons say what they will cover: "Play bars 5–8", "Sing bars 5–8", "Retry bars 5–8". On phones Play keeps the short word. |
| 4 | Nothing on the score showed the selection or that it was looping. The score did not look clickable. | The selection is shaded and labelled on the score, the strip shows "on repeat" and Loop is pressed, and the bar under the mouse lights up with a pointer cursor. |
| 5 | Starting in the middle of a song started without a count-in unless the metronome setting was on, so the first note came without a beat. | Starting from a selection always counts in one bar, and the readout shows "Count-in…". |
| 6 | The bar lists showed the pickup as "0". | They show "Pickup", matching how feedback names it. |
| 7 | No keyboard shortcuts. Playback buttons had no visible focus ring. | Space, R and Esc work, are named in tooltips, and stay out of the way of fields and dialogs. The player buttons, strip, take card and library have visible focus outlines. |

There was also a correctness fix: a passage take no longer counts as the song's stars or best score (see above).
