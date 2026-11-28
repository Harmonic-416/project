## Purpose

Help guitarists and vocalists rehearse Songs alongside finished recordings contributed by their bandmates.

## ADDED Requirements

### Requirement: Opt-in shared song version (F26)

After a signed-in musician sends a recorded take to a friend, the received attempt SHALL offer **Convert to shared attempt**. Conversion SHALL create a separate song card for both musicians, labeled **Shared rehearsal**. Harmonic SHALL choose the recipient’s newest recorded attempt with a reliable song match and the sender’s practice mode, when one exists.

#### Scenario: Recipient leaves the share as received

- **WHEN** a friend opens a received take without converting it
- **THEN** recipients can open the ordinary share
- **AND** Harmonic creates neither a shared version nor collaboration invitations

#### Scenario: Recipient confirms the offer

- **WHEN** the recipient confirms the offer for a received take
- **THEN** both can open the same shared version from Songs
- **AND** the shared version is labeled as a shared rehearsal in Songs
- **AND** the original song and take remain independently accessible under their original permissions

#### Scenario: No recorded take matches the song and mode

- **WHEN** the recipient converts a take and has no recording of the same song in the sender’s mode
- **THEN** Harmonic creates the shared song card and offers to record against the shared guide
- **AND** a title-only match or a different practice mode is never selected as the recipient’s take

### Requirement: Explicit and labeled contributions (F26)

Confirmation SHALL contribute the compatible pair with editable labels. Participants SHALL explicitly submit replacements with a nonblank label. Harmonic SHALL show each part label and contributor name, limit access through the rehearsal to participants, and allow withdrawal without deleting the source take.

#### Scenario: Two guitarists enter the same label

- **WHEN** two accepted musicians each submit an eligible take labeled “Guitar”
- **THEN** both tracks appear with “Guitar” and their respective contributor names

#### Scenario: Invitation acceptance is separate from contribution

- **WHEN** a musician accepts the invitation and has yet to submit a labeled take
- **THEN** Harmonic grants the musician access to the shared version
- **AND** the musician’s recordings remain outside the mix

### Requirement: Aligned shared playback (F26)

Harmonic SHALL play eligible contributed recordings together on a common arrangement timeline. When compatibility or timing cannot be established for a selected take, Harmonic SHALL explain why and offer to record a fresh pass when a shared guide is available. Live microphone audio SHALL stay on the device.

#### Scenario: Takes enter at different points in the arrangement

- **WHEN** a vocal and a guitar contribution have different entrances and valid timing against the same arrangement
- **THEN** playback preserves their respective entrances when started or sought

#### Scenario: A solo practice take pauses mid-song

- **WHEN** a selected take pauses in a way that prevents reliable playback against the group timeline
- **THEN** Harmonic leaves it out of the playable mix and offers a fresh pass against the guide

### Requirement: Practice with your own part muted (F26)

When a listener has a playable contribution and at least one other participant has a playable contribution, Harmonic SHALL let the listener switch between full-mix playback and practice with their own track muted. Muting SHALL use the listener’s contributor identity and apply only to their playback.

#### Scenario: A guitarist practices alongside their band

- **WHEN** a guitarist selects **Practice without my part** while the full mix plays
- **THEN** their own track goes silent and the vocalist and second guitarist continue from the current playback position
- **AND** selecting the full mix restores their track
- **AND** other listeners’ playback settings remain independent
