## ADDED Requirements

### Requirement: A passage take is scored as a passage (F14)

A recorded take of a selected passage SHALL judge only the notes inside the passage. It SHALL leave every other note unjudged rather than missed. Its score SHALL never stand for the whole song: it SHALL NOT set the song's stars, and it SHALL NOT count as the song's or a session's best score. History SHALL label it with the bars it covered.

#### Scenario: Two good bars don't make a three-star song

- **GIVEN** a song whose best whole take is 64%
- **WHEN** the singer sings bars 2–3 perfectly as a passage take
- **THEN** the take card reads "Bars 2–3 only" and counts only those bars' notes
- **AND** the song card's stars and Practice sessions' best stay as they were
- **AND** the attempt row reads "Bars 2–3 only"
