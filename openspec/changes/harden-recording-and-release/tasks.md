## 1. Recording recovery

- [x] 1.1 Map microphone errors to consistent messages and recovery actions in Guitar Songs, Vocal Songs, and Shared rehearsal using the existing capture entry points.
- [x] 1.2 Surface attempt save, audio upload, and share or contribution status where applicable. Retain the finished recording after failure while its view remains open.
- [x] 1.3 Make retries reuse the existing attempt and uploaded audio. Verify a failed replacement leaves the previous rehearsal contribution playable until the new contribution succeeds.
- [ ] 1.4 Verify permission denial, missing microphone, failed upload, and failure between upload and contribution. Cover the existing privacy and recording-retention choices.

## 2. Release verification

- [x] 2.1 Start an isolated local Supabase stack in CI and supply its status JSON to the rehearsal integration test. Make the check a release dependency and fail if the test skips.
- [x] 2.2 Confirm the replacement case passes with two signed-in users and an already-open listener view.
- [ ] 2.3 Run the documented manual release checklist on mobile Safari and desktop Chrome, recording the build and observed outcomes.
