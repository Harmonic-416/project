# Tasks

## 1. shared-song-rehearsal

### Milestone A — Prove that the takes can play together

- [ ] 1.1 Pick one guitar-and-vocal arrangement as the v1 reference fixture. Document the score files, their explicit arrangement link, the guide, the tempo, and a recognizable entrance later in the song. Verify both Songs views can open their respective score.
- [ ] 1.2 Inventory the timing and arrangement metadata on recent guitar and vocal recordings. Record which fields can establish compatibility for each instrument and prepare three fixtures: an aligned take, a take with a known start offset, and a take that pauses mid-song.
- [ ] 1.3 Prototype local playback of the fixtures against one clock. Verify the early and late entrances line up after play and seek on desktop and a target tablet. Record the observed drift and agree on a pass threshold before building the sharing flow.

**Milestone exit:** Two independently captured parts stay aligned against the same guide. Use the result to decide which existing takes can qualify. If old recordings lack sufficient metadata, route them to a fresh pass.

**Milestone A findings:** The built-in Guitar and Vocal editions of “Ode to Joy” each contain eight measures, but their declared tempos are 100 and 120 BPM. Use them as candidate score files with an explicitly agreed guide tempo. Takes captured at their respective defaults cannot be aligned with one start offset.

Desktop Chrome offline playback used separate synthetic audio buffers at 44.1 and 48 kHz, with the second buffer starting 237 ms late. Scheduling both against one Web Audio clock with the known offset recovered four matching landmarks from the start and two after seeking to 7 seconds. Measured skew was 0 samples at the fixture's landmarks. Inserting a 600 ms mid-song pause left the later landmarks 600 ms apart.

Guitar Songs saves recording-to-score timing when available. Wait for me timing can hold and jump, and Trouble spots timing can include pauses and seeks. The vocal recording share path supplies the recording but no equivalent timing map. For v1, favor fresh guide-backed passes and treat existing takes as eligible only where their timing and arrangement can be established. The synthetic test verifies scheduling under controlled conditions. Independent microphone captures and tablet playback remain open, along with the acceptance threshold for that device test.

### Milestone B — Build consent and private access

- [x] 1.4 Add the private shared-version record and its arrangement reference. Verify retrying creation returns the same version and each musician's source song and attempt remain independent.
- [x] 1.5 Add participant invitations and responses. Verify invitees can accept or decline independently, pending invitees cannot open the mix, and unrelated accounts are denied.
- [x] 1.6 Add a contribution record tied to an accepted member and their own finished attempt. Verify accepting adds no recording, blank labels are rejected, and two musicians can use the same label.
- [x] 1.7 Authorize recording access through accepted membership and an active contribution. Verify direct requests from unrelated or pending accounts fail and access to an original take follows its existing rules.
- [x] 1.8 Add contribution withdrawal. Verify the track disappears for other members on refresh, new recording URLs cannot be issued through the shared version, and the original take is still available to its owner.

**Milestone exit:** Two test accounts can join and explicitly contribute. A third account cannot access the shared mix or its recordings.

**Milestone B verification:** The migration passed the three-account authorization flow in embedded PostgreSQL, followed by a signed URL integration test against local Supabase Auth and Storage. A pending invitee and an unrelated account could not sign a private contribution. An accepted collaborator could sign and retrieve it. Withdrawal removed the recording path from the rehearsal and denied new signatures. A previously issued URL remained usable until its expiry. The recording owner and an ordinary friend-share recipient retained access under their respective permissions.

### Milestone C — Connect the workflow to Songs

- [x] 1.9 Check arrangement eligibility for selected recipients after a recorded friend share. Start with known arrangement IDs and explicitly linked guitar and vocal scores. Verify a title-only match leaves the normal share flow intact and the prompt exposes no recipient library details.
- [x] 1.10 Add the optional shared-version offer to the friend share flow. Verify dismissing it creates no version or invitation and confirming it invites the selected participants to one version.
- [x] 1.11 Add invitation responses and a way to reopen an accepted version from Songs. Verify the sender and recipient can reach the same version through their respective Guitar or Vocal Songs entry points.
- [x] 1.12 Add the take-selection and labeling form. Verify each submitted track shows the contributor name and free-text label and the group can distinguish duplicate labels.
- [x] 1.13 Apply the compatibility rules from Milestone A to existing takes. Verify compatible recordings with a known offset pass and takes with uncertain timing, incompatible arrangement, or mid-song pauses are excluded with a reason.
- [x] 1.14 Add guide playback and local capture for a fresh pass. Verify a new recording captures the complete arrangement with a start offset and no live mic audio or unconfirmed recording is uploaded.
- [x] 1.15 Connect reviewed fresh passes to contribution submission. Verify canceling leaves the mix unchanged and explicitly submitting a completed pass makes it available to accepted members.

**Milestone exit:** A guitarist can share a take, a vocalist can accept and submit a labeled pass, and both can reopen the group version.

**Milestone C verification:** The Songs integration test used separate guitarist and vocalist accounts against local Supabase. It checked title-only mismatch, invitation and acceptance, rejection of missing timing, pauses, slower tempo and partial coverage, and acceptance of a guitar fixture with a fixed 237 ms start offset. A fresh vocal fixture stayed local during preview and discard, then uploaded with its timing after explicit contribution. Both accounts reopened the same version. Matching covers the explicitly paired built-in “Ode to Joy” scores and recipients with a saved attempt on that pair.

The guide uses a four-beat count-in and eight bars at 100 BPM. A separate desktop Chrome check with a synthetic microphone exercised the actual recorder, including cancellation. The completed recording decoded to 21.96 seconds and covered the guide window from 2.50 to 21.70 seconds. This establishes the capture and submission path. Independent physical guitar and vocal performances and tablet playback remain unverified under Milestone A.

### Milestone D — Make it useful for rehearsal

- [x] 1.16 Connect authorized contribution playback to the shared clock. Verify tracks start, pause, and seek together, including a take whose first entrance is later than the others.
- [x] 1.17 Add full-mix and **Practice without my part** playback. Verify the toggle uses the contributor account, preserves playback position, and leaves other listeners' settings independent.
- [x] 1.18 Handle pending, unavailable, and withdrawn tracks in Songs. Verify the rehearsal control requires one's own playable take and at least one playable take from another person.
- [x] 1.19 Run the full flow with a vocalist and two guitarists on separate accounts. Verify compatible-take reuse, the guide-recorded fallback, duplicate labels, private access, and local muting. Recheck the existing friend-share flow for both instruments.

**Milestone exit:** All three musicians can hear the same full mix. Each can mute their own part and rehearse with the other two.

**Milestone D verification:** Three separate local Supabase accounts exercised the Songs flow with test recordings, signed downloads, and a controlled audio clock. Each account could start, seek, pause, and mute its own contribution independently. A pending invitee could not sign a private track, an unreadable recording was skipped with a message, and a withdrawal disappeared after refreshing. Ordinary friend shares still worked for both instruments.

Desktop Chrome rendered three synthetic audio parts with different start offsets using the production transport. The second guitar entered late as scheduled. At the measured markers, onsets matched to the sample after initial play, seeking, and a pause followed by a seek. Each mute choice removed only its own part. The independent physical recordings and tablet run tracked in Milestone A remain open.

## Estimate and v1 limits

Budget roughly **one to two weeks for one developer**, including device checks and cross-instrument integration. Re-estimate after Milestone A if either capture path needs changes to produce recordings with reliable timing. Once the timing contract is established, private access and playback can be developed in parallel.

Use one active contribution per participant. Recipient-initiated rehearsal supports catalog IDs, exact score fingerprints, and explicit arrangement links. Matching distinct scores by musical similarity, audio warping, mix export, and live collaboration remain outside the initial delivery.

**Received-run revision:** A recipient can start a labeled shared version from Home’s ordinary received attempt. The local integration passed for a non-Ode score, including title-only rejection, dismissal, auto-contribution of both compatible takes, restart-safe creation, and reopening from both Songs libraries. It also exercised recovery when neither old take carries usable timing.
