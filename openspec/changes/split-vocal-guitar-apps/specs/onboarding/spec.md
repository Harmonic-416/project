## MODIFIED Requirements

### Requirement: One-screen welcome with instrument choice
On the first open in a browser of either app, the system SHALL show a single welcome screen for that app. It SHALL name the app's sections in one line each and offer that app's setup step and **Just look around**: **Tune up first** in Guitar, which SHALL open the Tuner, and **Warm up first** in Vocal, which SHALL open the warm-up. Just look around SHALL leave the user on the app's Songs section. The welcome SHALL be a single screen (no further steps) and SHALL be dismissible at any time without choosing. It SHALL NOT be shown again automatically once chosen or dismissed. When the app is opened from a shared-run, rehearsal or invite link, the welcome SHALL NOT be shown on that open; it SHALL be shown on the next open that has no such link.

#### Scenario: First open shows the app's welcome
- **WHEN** a user opens the Guitar app for the first time in this browser, with no link
- **THEN** "Welcome to Harmonic Guitar" is shown with Guitar's sections, Tune up first and Just look around

#### Scenario: The setup choice opens the setup step
- **WHEN** the user chooses Tune up first in the Guitar welcome
- **THEN** the Guitar app opens on the Tuner
- **WHEN** the user chooses Warm up first in the Vocal welcome
- **THEN** the Vocal app opens on the warm-up

#### Scenario: The welcome can be left without choosing
- **WHEN** the user dismisses the welcome by its close control or the Escape key, or chooses Just look around
- **THEN** the app stays on its Songs section
- **AND** the welcome is not shown on later opens

#### Scenario: A shared link is never interrupted
- **WHEN** a first-time user opens an app from a shared-run or invite link
- **THEN** the shared run or invite opens directly, with no welcome
- **AND** the welcome is shown on the next open without a link
