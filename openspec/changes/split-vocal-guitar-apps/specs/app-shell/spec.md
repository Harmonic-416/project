## Purpose
How Harmonic is split into two apps: Vocal and Guitar, each at its own address on one site. The bare address forwards to them, links and sign-in reach the right one, and each app has its own Account page in place of a shared Home.

## ADDED Requirements

### Requirement: Two apps at separate addresses
The system SHALL serve Harmonic Vocal at `/vocal` and Harmonic Guitar at `/guitar`, from one codebase and one deployment. Each app SHALL open on its own instrument's screens, with that instrument's section bar as its navigation. The system SHALL NOT show a shared Home screen or a tab bar that switches between instruments. Each app's page SHALL load only its own instrument's code.

#### Scenario: Each address opens its own app
- **WHEN** a user opens `/vocal`
- **THEN** the Vocal app opens on its Songs section, with no Guitar or Home navigation
- **WHEN** a user opens `/guitar`
- **THEN** the Guitar app opens on its Songs section, with no Vocal or Home navigation

### Requirement: The bare address forwards
The bare address `/` SHALL have no screen of its own. It SHALL forward to `/guitar` when its query names guitar (`instrument=guitar`). Otherwise it SHALL forward to the app most recently open in the same browser tab, or else to `/vocal`. It SHALL keep the query string and fragment unchanged.

#### Scenario: A plain visit lands in Vocal
- **WHEN** a user opens `/` in a new tab with no query
- **THEN** the browser is at `/vocal`

#### Scenario: Links from before the split still open
- **WHEN** a user opens `/?attempt=<id>&instrument=guitar`
- **THEN** the Guitar app opens that shared attempt
- **WHEN** a user opens `/?attempt=<id>` or `/?invite=<code>`
- **THEN** the Vocal app opens the shared attempt, or Friends with the invite

#### Scenario: Sign-in comes back to the app it started from
- **WHEN** a user starts signing in from the Guitar app and the provider returns to `/` with its result in the query or fragment
- **THEN** the browser is forwarded to `/guitar` with the same query and fragment, and the sign-in completes there

### Requirement: Links open in the app they belong to
Share links SHALL point into the attempt's own app (`/vocal?attempt=<id>`, or `/guitar?attempt=<id>&instrument=guitar`). A share or rehearsal link opened in the other app SHALL be forwarded to its own app before anything renders.

#### Scenario: A sung attempt opened at the Guitar address
- **WHEN** a user opens `/guitar?attempt=<id of a sung attempt>`
- **THEN** the browser is forwarded to `/vocal?attempt=<id>` and the attempt opens there

### Requirement: An Account page in each app
Each app SHALL offer an Account page, opened from the account control in its header and from any prompt to sign in. Signed out, it SHALL offer sign-in. Signed in, it SHALL show the account, a way into Friends, and the attempts friends sent the user and the user sent them. Opening an attempt SHALL show it in this app when it is this instrument's, and in the other app otherwise. The page SHALL have a way back to the app.

#### Scenario: The account chip opens the Account page
- **WHEN** a signed-out user selects the account chip in the Guitar app
- **THEN** the Guitar app's Account page shows the sign-in options and a way back to Guitar

#### Scenario: An attempt for the other instrument
- **WHEN** a signed-in user in the Vocal app opens a guitar attempt from the Account page
- **THEN** the Guitar app opens that attempt
