## ADDED Requirements

### Requirement: Continuous playhead

During Vocal playback the rendered score SHALL show a thin vertical line spanning every staff of the current system that moves continuously at the music's pace, read every frame from the same transport clock as the audio. At a system break or repeat it SHALL run to the bar's right edge and then appear at the next stop.

#### Scenario: Smooth at any tempo

- **WHEN** a singer plays a song at any tempo setting
- **THEN** the line moves every frame with no jump beyond what the tempo implies, and sits on each notehead when that note sounds

#### Scenario: Pause, seek and passage repeat

- **WHEN** playback is paused, seeked, or wraps a repeated practice passage
- **THEN** the line rests where the audio stopped, moves to the seek point, or returns to the passage start, without drifting from the audio

#### Scenario: Reduced motion

- **GIVEN** the device asks for reduced motion
- **THEN** the line steps once a beat instead of gliding and the view jumps instead of easing
