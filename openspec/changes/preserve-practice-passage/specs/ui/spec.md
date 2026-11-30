## ADDED Requirements

### Requirement: Practice passage continuity

Guitar and Vocal Songs SHALL retain the selected score passage while the musician switches practice modes, reviews a take, or retries within the same song. Practice modes SHALL use the selected start and end as their run bounds. The selected range SHALL remain visible and editable, independently of whether playback repeats it.

#### Scenario: Switch from listening to performance

- **GIVEN** a musician has selected bars 5–8 in Listen
- **WHEN** they switch to Wait for me or Trouble spots and start
- **THEN** the practice run starts at bar 5 and uses bar 8 as its final measure
- **AND** the workspace still shows bars 5–8 when they switch back to Listen

#### Scenario: Review a take and retry

- **GIVEN** a musician finishes a take with a passage selected
- **WHEN** they review or seek within the take and choose Retry passage
- **THEN** a fresh run starts at the selected passage beginning with the same part and compatible tempo
- **AND** take review uses the recording's own timing

#### Scenario: Disable repeat or clear the passage

- **WHEN** a musician disables repeat
- **THEN** the selected range remains available for a single pass and retry
- **WHEN** they clear the passage or open a different song
- **THEN** the previous range no longer constrains playback or practice

#### Scenario: The selected range cannot be reused

- **WHEN** a part or score version changes and the selected endpoints cannot be mapped
- **THEN** the app clears the range and explains why
- **WHEN** a backing source cannot play the selected score range
- **THEN** the app explains the limitation and retains the selection for compatible practice
