# Spec Delta

## ADDED Requirements

### Requirement: Replay library of trouble spots (F14)
After a recorded vocal attempt, the system SHALL list the passages that went badly as spots. A note SHALL count as a problem when it was missed, sung flat, sung sharp, or sung unsteadily. Problem notes in adjoining bars SHALL form one spot, bounded by bar lines and at most four bars long, named by its bars and what went wrong.

For each spot the system SHALL let the singer hear the passage, hear their own recording of just that passage, loop the passage, and re-record it.

Each spot SHALL carry a status: open, improved (less bad than when found) or resolved (no problem left). A resolved spot SHALL stay in the list, marked as fixed.

#### Scenario: Bad passages become named spots
- **WHEN** an attempt misses every note in bars 3 and 4 and sings bar 7 about 40 cents flat
- **THEN** the library lists "Bars 3–4" as missed and "Bar 7" as flat
- **AND** the notes of bar 7 are marked off pitch on the score, not missed

#### Scenario: A spot's own take is played back
- **WHEN** the singer asks for their take of a spot
- **THEN** only that passage of the recording plays, found by score time, whatever count-in or tempo the take had

#### Scenario: A spot clears when it is fixed
- **WHEN** a spot is re-recorded and no problem is left in its bars
- **THEN** it shows as fixed, with what it was, and the other spots are unchanged

### Requirement: Record from a spot (F14)
The system SHALL let the singer record a take that starts at a chosen note or covers a chosen range of bars. A take over a range SHALL count in and stop by itself at the end of the range.

A partial take SHALL be merged into the current attempt: only the notes it covered SHALL be judged again, and every other note SHALL keep its result. Notes a take did not reach SHALL NOT be counted as missed.

#### Scenario: A range take updates only its bars
- **WHEN** an attempt of 30 notes has 7 missed in bars 3–4 and those bars are re-recorded cleanly
- **THEN** the attempt shows 30 of 30 notes sung
- **AND** the pitch trace outside bars 3–4 is the one from the first take

#### Scenario: Stopping early does not count the rest as missed
- **WHEN** the singer presses Stop after the first 12 of 30 notes
- **THEN** 12 notes are judged and the other 18 are shown as not sung yet
