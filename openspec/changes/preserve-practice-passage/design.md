## Decisions

### Keep the passage in the song workspace

Reuse the existing score bounds or saved passage representation where possible. Keep the active range above the individual mode and playback components. Derive each mode's transport bounds from the same musical range using its current timing data. Keep the repeat toggle separate so a mode can play the range once while still honoring the selection.

### Keep playback and review independent

Switching modes stops the previous transport and initializes the next run at the selected start. A take's own playback, seek position, and timing remain tied to the recording. Reviewing or seeking a take does not edit the active practice passage. Retry starts a fresh run using the active range. Keep part and compatible tempo, and retain tempo settings for return to a mode that supports them.

### Handle changes in score and context

Clear the range when the user explicitly clears it or opens another song. Preserve it when the same song changes part or version and both endpoints still map to the score. If the range cannot be mapped, show that it was cleared and let the musician choose a new one. When an active backing source has no reliable mapping for the passage, explain the limitation and keep the score selection available for compatible practice.
