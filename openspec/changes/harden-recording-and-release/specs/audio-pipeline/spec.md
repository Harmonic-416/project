## ADDED Requirements

### Requirement: Recoverable microphone setup

Harmonic SHALL provide consistent microphone status and actionable recovery across Guitar Songs, Vocal Songs, and Shared rehearsal recording.

#### Scenario: Permission is denied

- **WHEN** the browser denies microphone access
- **THEN** Harmonic explains how to enable microphone access and offers a way to try again

#### Scenario: No suitable microphone is available

- **WHEN** the microphone is missing, unavailable, or recording is unsupported
- **THEN** Harmonic identifies the problem and shows the appropriate recovery action when one is available

### Requirement: Finished take recovery

Harmonic SHALL distinguish an attempt saved without audio, an audio upload in progress, audio saved, and a successfully shared or contributed take wherever those states apply.

#### Scenario: Upload fails while the recording view remains open

- **WHEN** upload fails after the musician finishes recording
- **THEN** Harmonic retains the finished audio and offers retry without requiring another recording
- **AND** retry reuses the saved attempt when one already exists

#### Scenario: Rehearsal contribution fails after upload

- **WHEN** recording upload succeeds but contributing the take fails
- **THEN** Harmonic shows the contribution failure and allows retry using the uploaded take
- **AND** Harmonic confirms contribution only after the shared rehearsal has accepted it
