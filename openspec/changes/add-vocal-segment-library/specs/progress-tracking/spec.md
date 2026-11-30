## ADDED Requirements

### Requirement: Saved practice sections

A saved section SHALL record its song, part and inclusive bar range, a name, and its recent scores and how many times it was practised. Every later take of exactly that song, part and bar range SHALL add its score (the share of the passage's notes that landed). After a section has been sung at 90% or better three times, the singer MAY mark it mastered. A mastered section SHALL stay in the library. Signed in, sections SHALL be kept on the account, private to their owner. Signed out, they SHALL be kept on the device and SHALL move to the account the first time the singer signs in on that device. The same passage SHALL be saved only once.

#### Scenario: Practising updates the section and it survives a reload

- **GIVEN** a saved section "Bar 4" scored 0% when it was saved
- **WHEN** the singer opens it and sings it at 100%
- **THEN** it shows last 100%, best 100%, 2 tries
- **WHEN** they reload the app (signed in, from the account; signed out, from the device)
- **THEN** the section and its stats are still there

#### Scenario: Signing in keeps what was saved signed out

- **GIVEN** sections saved while signed out on this device
- **WHEN** the singer signs in
- **THEN** those sections are on their account, without duplicating a passage already there
