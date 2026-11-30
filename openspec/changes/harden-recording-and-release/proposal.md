## Why

Microphone failures and interrupted uploads can stop a practice session or leave musicians unsure whether a take was saved or shared. The multi-user rehearsal regression test also skips in the normal frontend CI job because it requires a local Supabase stack.

## What Changes

- Give Guitar Songs, Vocal Songs, and Shared rehearsal consistent microphone readiness, error messages, and recovery actions.
- Keep a finished take available for upload retry while its recording view remains open. Distinguish attempt saving, audio upload, and rehearsal contribution.
- Gate releases on the existing multi-user rehearsal test against a disposable Supabase stack, and document hands-on release checks for desktop Chrome and mobile Safari.

## Capabilities

### Modified Capabilities

- `audio-pipeline`: Microphone recovery and finished-take save and upload states.
- `deployment`: Required multi-user rehearsal verification and real-device release checks.

## Impact

Microphone capture entry points, take save and contribution flows, GitHub Actions, and the release checklist. Recovery across a reload or closed tab is outside this change.
