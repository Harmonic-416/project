# Spec Delta

## ADDED Requirements

### Requirement: Usage Analytics
The system SHALL record, for each signed-in user, the active seconds and the number of visits per screen per day,
as one row per user, day and screen, with no IP address, user agent, URL or free text. Time SHALL count only while
the user is signed in, the tab is visible and the user interacted with the page within the last two minutes. The
system SHALL NOT record anything for signed-out visitors or when the browser sends Do Not Track or Global Privacy
Control. Rows SHALL be written only through a server function that takes the user from the session, the day from
the server clock, accepts only screens on a fixed list and clamps each call to 90 seconds. A user SHALL be able to
read only their own rows. Analytics SHALL never block the interface or show an error.

#### Scenario: Time on a screen
- **WHEN** a signed-in user opens Vocal → Learn and uses it for three minutes
- **THEN** today's `vocal.learn` row for them gains about 180 seconds and one visit

#### Scenario: Tab left open
- **WHEN** a signed-in user leaves a visible tab untouched overnight
- **THEN** at most two minutes after their last interaction are counted

#### Scenario: Not recorded
- **WHEN** a visitor is signed out, or their browser sends Do Not Track or Global Privacy Control
- **THEN** nothing is sent and no row is written

#### Scenario: Only the user's own rows
- **WHEN** another user, or a signed-out caller, tries to read or write a user's usage rows or record an unknown screen
- **THEN** the request is refused and the rows are unchanged
