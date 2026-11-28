# Design

## Shared version and consent

A shared version records the reference arrangement, its members, and each member’s selected finished take. The ordinary friend share is the entry point. Only the recipient can confirm creation from that share. With compatible timing, the sender’s already-shared take and the recipient’s matching take seed the version. The original recording is shared with the same recipient. There is one active track per person, and contributors can edit their labels, replace their take, or withdraw it.

Use Supabase access checks for the shared version, its contributions, and any recording URLs issued through it. Pending or declined invitees receive no mix access. Explicit withdrawal removes the contribution from the shared version and prevents issuing further access to it through that version. Existing links expire according to their normal lifetime. Keep the ordinary take share and each user’s original history independent of this collaboration. Use an idempotent creation action so retrying the same request cannot create duplicate versions.

## Matching and playback

Match catalog identifiers, exact score fingerprints, and explicit cross-instrument arrangement links. Compare the received run with the recipient’s saved file or attempt history. A title alone is insufficient to trigger a suggestion. Keep other library details out of the received-run prompt.

Use the first compatible full take to establish the arrangement’s duration. Import an existing take only when the score identity and timing map support a fixed start offset and the same duration. Pauses, missing timing, and incompatible arrangements need a new pass. A compatible contribution can serve as the guide for the matching song. Ode to Joy also has a built-in click guide at its 100 BPM rehearsal tempo. Record against the guide locally and upload the finished take after the contributor confirms.

Play the accepted, aligned tracks as separate audio sources against one transport clock. The score cursor follows that clock where the corresponding score is available. Muting the listener’s track adjusts local playback immediately without seeking the other tracks or changing the shared version. Review playback can include every available track. Practice mode needs at least one playable contribution from another member.
