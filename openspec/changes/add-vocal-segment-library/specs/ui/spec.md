## ADDED Requirements

### Requirement: Pick bars on the score and practise from them

The Vocal song screen SHALL let a singer select any bar or range of bars by tapping or clicking the rendered score. A second tap SHALL stretch the selection to the tapped bar, Shift-click SHALL stretch it from its first bar, and a mouse drag SHALL select the bars it crosses. The selection SHALL be the song's practice passage, the same one the From/To lists, saved sections and trouble spots set. The score SHALL shade and name the selection and number every bar. Play and Sing SHALL name the selected bars, and starting from a selection SHALL count in one bar first, whatever the metronome's count-in setting. In Listen, the selection SHALL be loopable.

#### Scenario: Tap two bars, then play from there

- **GIVEN** Amazing Grace is open in Listen with nothing selected
- **WHEN** the singer taps bar 2 and then bar 5 on the score
- **THEN** bars 2–5 are shaded and labelled "Bars 2–5", and the player reads "Play bars 2–5" and "Sing bars 2–5"
- **WHEN** they press Play
- **THEN** one bar is counted in and playback starts at bar 2 and stops after bar 5

#### Scenario: Keyboard

- **WHEN** focus is not in a text field, list or dialog
- **THEN** Space plays or pauses, R starts or stops a take, and Esc clears the selection
- **AND** Space on a focused button keeps the button's own meaning

### Requirement: Practice library view

The Vocal tab SHALL offer a practice library listing the singer's saved sections across all their songs. Each row SHALL show song, part, bar range, last score, best score, times practised and a trend. Rows SHALL be sorted worst first by default, with mastered sections after the rest. Tapping a row SHALL open that song on that part in Listen, with those bars selected and on repeat. An empty library SHALL explain how sections get there. A take card SHALL offer each trouble spot for saving with one tap, plus Save all, and the passage strip SHALL save the current selection.

#### Scenario: Save a spot and come back to it

- **GIVEN** a take of bars 2–5 found bar 4 sung flat
- **WHEN** the singer taps Save beside "Bar 4 · flat"
- **THEN** the library lists "Amazing Grace · Bar 4 · flat on G4" with its score from that take
- **WHEN** they open it from the library
- **THEN** Amazing Grace opens in Listen with bar 4 selected and on repeat
