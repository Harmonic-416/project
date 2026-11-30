# Spec Delta

## MODIFIED Requirements

### Requirement: Usage Analytics
The system SHALL record, for each signed-in user, the active seconds and the number of visits per screen or pop-up
dialog, as one row per user, day and name and one row per user, session and name, with no IP address, user agent,
URL or free text and no timestamp finer than a day. Time SHALL count only while the user is signed in, the tab is
visible and the user interacted with the page within the last two minutes, or within the last thirty minutes
while the app is playing or listening. While a dialog is open its time SHALL be credited to the dialog and not to
the screen underneath. A session SHALL be one sitting, identified by a random id that identifies nothing else; a
new session SHALL begin when counting resumes after thirty minutes with nothing counted, and a reload within
that time SHALL continue the same session. The system SHALL NOT record anything for signed-out visitors or when
the browser sends Do Not Track or Global Privacy Control. Rows SHALL be written only through a server function
that takes the user from the session, the day from the server clock, accepts only names on a fixed list, clamps
each call to 90 seconds and keeps at most 50 sessions per user per day. A user SHALL be able to read only their
own rows. Analytics SHALL never block the interface or show an error.

#### Scenario: Time on a screen
- **WHEN** a signed-in user opens Vocal → Learn and uses it for three minutes
- **THEN** today's `vocal.learn` row and their current session's `vocal.learn` row each gain about 180 seconds and one visit

#### Scenario: Time in a dialog
- **WHEN** a signed-in user with a song open opens Song settings for twenty seconds and closes it
- **THEN** `modal.vocal.settings` gains about 20 seconds and one visit, and `vocal.song` gains none of those seconds

#### Scenario: Singing along hands-free
- **WHEN** a signed-in user plays a four-minute song and sings without touching the page
- **THEN** the four minutes are counted

#### Scenario: Tab left open
- **WHEN** a signed-in user leaves a visible tab untouched overnight with nothing playing
- **THEN** at most two minutes after their last interaction are counted

#### Scenario: A new sitting
- **WHEN** a signed-in user comes back to the open tab after forty-five minutes away
- **THEN** the time from then on is recorded under a new session, and the earlier session's rows are unchanged

#### Scenario: Not recorded
- **WHEN** a visitor is signed out, or their browser sends Do Not Track or Global Privacy Control
- **THEN** nothing is sent and no row is written

#### Scenario: Only the user's own rows
- **WHEN** another user, or a signed-out caller, tries to read or write a user's usage rows or record an unknown name
- **THEN** the request is refused and the rows are unchanged
