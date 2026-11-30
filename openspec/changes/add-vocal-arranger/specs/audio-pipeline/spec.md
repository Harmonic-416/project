# Spec Delta

## ADDED Requirements

### Requirement: Vocal arranger (F42)
The system SHALL turn a recording of a song into a new arrangement for voices — TTBB, SATB or two parts — with the song's melody in one part and its chords sung by the others. The arrangement SHALL open in the Vocal tab like any other song, with playback, a tab per part, part practice and MIDI and MusicXML export. Arranging from an audio file SHALL run on the device without uploading the recording.

#### Scenario: A song with a band becomes TTBB
- **WHEN** a user arranges a recording of a solo singer with a band for TTBB
- **THEN** a four-part score opens with Tenor 1, Tenor 2, Baritone and Bass
- **AND** the melody is in Tenor 1, in a key that fits its range
- **AND** the other parts sing the chord on each beat in their ranges, without crossing the melody

#### Scenario: A YouTube link names the performance
- **WHEN** a user pastes a YouTube link and chooses an audio file
- **THEN** the arrangement is titled after the video and links back to it

#### Scenario: Team members arrange from the link alone
- **WHEN** a signed-in user on the arranger list asks for an arrangement of a YouTube link
- **THEN** the job is queued and its progress shown
- **AND** the arrangement opens when the server has finished it
- **AND** no audio is kept on the server or sent to the user
- **AND** the sung words are written under the notes, the published lyrics when they can be found

#### Scenario: Others can't queue server jobs
- **WHEN** a user not on the arranger list asks the server for an arrangement
- **THEN** the request is refused and the user is told to choose the audio file instead

### Requirement: Arranger pipeline switches on the worker

The arranger worker SHALL run today's pipeline unless switched otherwise in its environment: `ARRANGER_FRONT=separation` (one htdemucs_6s pass for singer, bass and band; the tune from a singing pitch tracker; chords from the band and bass stems), `ARRANGER_TEXTURE=1` (the a cappella texture backing) and `ARRANGER_SOLO=lyrics` (the lyrics-first solo). Arranging in the browser SHALL keep the classic front end and block-chord backing. Chords SHALL always come from the audio.

#### Scenario: An unchanged worker arranges as before
- **WHEN** none of the switches is set
- **THEN** the worker isolates only the vocals, hears the tune with Basic Pitch and the chords from the whole song, and writes block-chord backing, as before

#### Scenario: Lyrics-first solo when the lyrics fit the recording
- **WHEN** `ARRANGER_FRONT=separation` and `ARRANGER_SOLO=lyrics` are set, LRCLIB has synced lyrics for the song, its track length is within 3 s of the recording's, and the forced alignment places at least 60% of at least 4 lines and 80% of the syllables
- **THEN** the solo is written one note per syllable with its word, Whisper is not run, and the job summary records `lyrics: 'aligned'` and `solo: 'lyrics-first'`

#### Scenario: Fallback to the tracked tune
- **WHEN** any of those checks fails, or the aligner errors
- **THEN** the tracked tune and Whisper's word placement are used, and the job summary records `solo: 'tracked'` with the reason
