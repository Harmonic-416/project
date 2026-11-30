# Add Vocal Arranger

## Why

Singers in the Vocal tab can only practise songs someone has already written down. A common ask from a cappella and choir singers is the reverse: "here's a song I like — give me parts for our group". Most pop recordings have one lead singer over a band, so there is nothing to *transcribe* into four voices; the parts have to be *arranged*. The Guitar tab already pulls an instrument out of a recording and writes down what it plays, on the device (`feat/guitar-audio-to-tab`); the same models can hear a song's lead vocal and its chords. This change adds the arranger as F42.

Arranging from a YouTube link was asked for explicitly. YouTube play-along scoring (F27) stays out of V1; this change touches YouTube only to *identify* a performance, and, for team members only, to fetch its audio on our own server.

## What Changes

- **Vocal arranger (audio-pipeline, new, F42).** Vocal → **Arrange a song for voices**:
  - the lead vocal is isolated (htdemucs_6s's `vocals` source, the guitar separator generalised to any source) and transcribed (Basic Pitch), then cut to one line;
  - the song's beat (Beat This!) and chord on every beat (`chords.js`) come from the whole recording, so an a cappella recording has chords too;
  - `arrange.js` writes **TTBB**, **SATB** or **two-part (TB)**: the tune in one part (TTBB: Tenor 1, or Tenor 2 as a barbershop lead), moved to the key that fits that part's range (or kept, by octaves only); the other parts sing the chords in block harmony, voiced by a Viterbi pass (chord tones in range, no crossing, bass on the root, complete chords, smooth motion, no parallel fifths/octaves);
  - the result is a four-staff MusicXML score that opens like any other song: playback, part tabs, practising one part with or without the others, MIDI and MusicXML export; it's kept under Home → My files.
- **From a file (everyone):** runs entirely on the device, like the guitar transcriber. Nothing is uploaded.
- **From a YouTube link:**
  - Everyone: the link (validated; title and channel from YouTube's oEmbed) names the arrangement and links back to the performance. The audio still comes from a file.
  - Team members on `arranger_access`: the link alone queues an `arrangement_job`. The arranger worker (`worker/arranger/`, a Node service on our own VM) fetches the audio with yt-dlp, runs the *same* pipeline code, uploads only the MusicXML to the private `arrangements` bucket, and deletes the audio. Ten jobs a day, two at a time.
- **Arranger agent (server path, off unless `ARRANGER_AGENT=1`; design in `agent-design.md`):** before the parts are written, a model (Claude Opus 5.5) checks the heard melody and its words and may only propose bounded edits (octave shifts, ±2-semitone fixes, merges, splits, drops, small retimes, syllable moves; never a new note); deterministic code applies them and verifies the result (range, leaps, scale, an edit budget, every word's syllables in order), retrying up to three times, and the melody is then fixed. A second model (Claude Sonnet 5.5) re-ranks the heard chord candidates per half-bar against that melody, checked the same way (a held melody note is always a chord tone). The parts stay deterministic, with a report on them. Any failed check, API error or timeout falls back to the plain arrangement; the job's `summary.agent` says what was checked, and the Vocal tab shows it with the spots to listen to.
- **Lyrics (server path):** the worker hears the words with Whisper (transformers.js, word timestamps) on the separated vocals and, when LRCLIB has the song's published lyrics, uses those words instead, timed line by line by LRCLIB's synced lines and word by word by Whisper (`lyrics.js`: `alignLyrics`). The words are split into sung syllables and written as MusicXML `<lyric>` under the tune, and under the other parts where they sing with it ("oo" where they hold chords alone).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `audio-pipeline`: adds the vocal arranger (F42).

## Impact

- **New code:** `app/src/tabs/vocal/arrange/` (`arrange.js` pure, `pipeline.js`, `youtube.js`), `components/ArrangePanel.jsx`, `src/lib/arrangements.ts`, `worker/arranger/`, migration `0011_arrangement_jobs.sql`; tests `app/tests/arrange.test.js`, `app/tests/youtube.test.js`, `tests/backend/arrangements.test.ts`.
- **Changed code:** `separate.js` (`separateSource`, any of the six sources; `separateGuitar` unchanged), `scoreXml.js` (`clef` and `fifths` options, flats in flat keys), `VocalTab.jsx`.
- **No new app dependencies or assets.** The models are the guitar transcriber's.
- **Arranger agent:** `app/src/tabs/vocal/arrange/agent/` (pure: draft, edits, gates, prompts, orchestration; no SDK), `worker/arranger/agent/client.js` (the only `@anthropic-ai/sdk` import, a new worker dependency), `components/AgentNotice.jsx`; tests `app/tests/melodyGate.test.js`, `harmonyGate.test.js`, `agentOrchestrate.test.js`, `agentClient.test.js`, `agentNotice.test.js`, `agentHardSong.test.js`, and `realSongAgent.test.js` (recorded real songs, skipped without `AGENT_FIXTURES`). `arrange.js` is refactored (`placeTune` → `songTrack` → `writeParts`) with `arrangeSong`'s output unchanged.
- **Infrastructure:** a VM running the worker (Node 22, ffmpeg, yt-dlp, the Supabase service-role key). It is optional: without it, links still work as references and arranging from files is unaffected.

## Risks

- **YouTube's terms forbid downloading.** The server path is limited to a hand-kept list of team members, keeps no audio, and serves only the notes. It can be switched off by emptying `arranger_access` or stopping the worker. Anything public would need a different source of audio.
- **Accuracy.** Notes and chords are heard, not known; the arrangement is a draft to correct by ear. Words land only where a melody note was heard (on the test song, 162 of 205).
- **Lyrics are copyrighted.** They are written only into the requesting user's private arrangement, as the audio-derived notes are.
- **The arranger agent sends the lyrics to a third-party API.** With `ARRANGER_AGENT=1` the worker sends the Anthropic API the aligned lyric words with the melody's note numbers, the chord names and the scale (never the audio, the title, the artist or the video), under Anthropic's standard API terms (not used for training; 30-day retention). These are the same words the worker already fetches from LRCLIB and writes into the user's private file. `AGENT_SEND_WORDS=0` keeps the words back (the melody is checked on its notes alone, and the syllables are placed as before). The agent costs an estimated $0.2–0.4 a song (up to ~$1 if every check needs all three attempts; estimated from prompt sizes, to be measured on the first real song) and is off by default.
- **A model's judgement in the score.** The models never write a pitch or a time: they choose among bounded edits and heard chord candidates, and only answers that pass the deterministic checks are used; otherwise the plain arrangement is written.

## Non-goals

- **Transcribing the parts of an existing multi-part performance.** Basic Pitch can't reliably pull overlapping voices apart; the parts are arranged from the lead line and the chords instead.
- **Lyrics when arranging from a file on the device** (Whisper in the browser is a later step), and **a score editor** for fixing notes and words.
- **Public YouTube downloading**, or downloading in the browser.
- Per the v1-scope OUT list: computer-vision finger placement (F25), group/social features (F26), YouTube play-along scoring (F27), Changes mode (F38), piano.
