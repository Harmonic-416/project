## ADDED Requirements

### Requirement: Shared rehearsal release verification

Harmonic SHALL run the multi-user rehearsal integration test in pull request and main-branch CI against an isolated local Supabase stack with Auth, Storage, Realtime, and repository migrations applied. Stack startup failures and skipped rehearsal tests SHALL fail the required check.

#### Scenario: A contributor replaces a take

- **WHEN** one signed-in musician replaces a take while another signed-in member has the rehearsal open
- **THEN** the test verifies that the listener can play the replacement without refreshing or reopening the rehearsal

### Requirement: Real-device release checks for recording

The release checklist SHALL record results on mobile Safari and desktop Chrome for microphone denial and recovery, recording, playback, retry after an interrupted upload, and reopening a saved take. Release sign-off SHALL record any unresolved failures and the release decision.

#### Scenario: A release candidate is checked

- **WHEN** a release candidate is prepared
- **THEN** the checklist identifies the tested build, browser and device, and outcome for each recording workflow
