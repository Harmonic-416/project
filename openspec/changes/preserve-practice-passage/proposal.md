## Why

Musicians repeat a passage by listening, performing, reviewing, and trying again. Harmonic can make them reselect the passage when moving between those steps. Vocal Listen currently clears its loop on a mode switch, and Guitar has separate paths for saved passages, trouble spots, and backing playback.

## What Changes

- Keep one selected score passage for each open Guitar or Vocal song workspace.
- Use the passage as the practice range across Listen, Wait for me, and Trouble spots, and restore it when returning from take review.
- Make Retry passage restart at the selected beginning while keeping the selected part and compatible tempo.
- Show the selected bar range and provide a clear way to change or clear it.

## Capabilities

### Modified Capabilities

- `ui`: Preserve and expose the practice passage throughout a song practice flow.

## Impact

Guitar and Vocal song workspaces, score controls, practice engines, take review and retry entry points, and regression tests. No account schema change is expected. Cross-device resume, a wider navigation redesign, and shared rehearsal playback changes are follow-up work.
