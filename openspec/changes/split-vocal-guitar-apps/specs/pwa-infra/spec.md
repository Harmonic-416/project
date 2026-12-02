## MODIFIED Requirements

### Requirement: Installable PWA Shell

The system SHALL ship a web app manifest per app (Harmonic Vocal, Harmonic Guitar), each with its own id, name, start URL and scope, and one registered service worker for the site. A supporting browser can then install each app to the home screen as a separate app and launch it standalone. The service worker SHALL serve each app's page for its address with any query string, and SHALL NOT serve the bare address's forwarding page for an app's address. (Enables the PWA delivery model; prerequisite for N4.)

#### Scenario: Browser offers installation of each app

- **WHEN** a user loads `/vocal` or `/guitar` over HTTPS in a PWA-capable browser and the installability criteria are met
- **THEN** the browser offers to install that app under its own name
- **AND** the installed app launches standalone at its own start URL (`/vocal` or `/guitar`)

#### Scenario: Service worker registers on load

- **WHEN** either app loads in a browser that supports service workers
- **THEN** the service worker registers and reaches an active/controlling state
- **AND** where service workers are unsupported, the app stays fully usable with no unhandled error

#### Scenario: A link with a query under the service worker

- **WHEN** the service worker controls the page and the user opens `/guitar?attempt=<id>`
- **THEN** the Guitar page loads once, with no reload loop
