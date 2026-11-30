## 1. Playhead

- [x] 1.1 Pure time→position map with system breaks, repeats and beat stepping (`playheadMap.js`, unit tests)
- [x] 1.2 Audible-time clock read from the Transport (`scoreClock.createAudibleClock`)
- [x] 1.3 Line controller: measure after every render, transform-only motion, follow-scroll, reader scroll wins (`scorePlayhead.js`)
- [x] 1.4 Wire into `SheetMusicViewer` and `useMidiPlayback`; remove per-onset cursor scheduling
- [x] 1.5 Optional note cue in Song settings
- [x] 1.6 Browser check: smoothness, notehead accuracy, drift after play-through, pause, seek, loop, tempo
