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
- **Lyrics (server path):** the worker hears the words with Whisper (transformers.js, word timestamps) on the separated vocals and, when LRCLIB has the song's published lyrics, uses those words instead, timed line by line by LRCLIB's synced lines and word by word by Whisper (`lyrics.js`: `alignLyrics`). The words are split into sung syllables and written as MusicXML `<lyric>` under the tune, and under the other parts where they sing with it ("oo" where they hold chords alone).

- **Worker pipeline switches (2026-11-30, opt-in):** `ARRANGER_FRONT=separation` (one htdemucs_6s pass for singer/bass/band, RMVPE for the tune, chords from the band with the bass stem's root), `ARRANGER_TEXTURE=1` (a cappella texture backing: bass line first, rhythm cells, block harmony in the final chorus) and `ARRANGER_SOLO=lyrics` (when LRCLIB's synced lyrics match the recording, the solo is one note per syllable, timed by MMS forced alignment, with a logged fallback to the tracked tune). All off by default; the browser path is unchanged. Chord names are now drawn on their own beat in every score (`scoreXml.js`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `audio-pipeline`: adds the vocal arranger (F42).

## Impact

- **New code:** `app/src/tabs/vocal/arrange/` (`arrange.js` pure, `pipeline.js`, `youtube.js`), `components/ArrangePanel.jsx`, `src/lib/arrangements.ts`, `worker/arranger/`, migration `0011_arrangement_jobs.sql`; tests `app/tests/arrange.test.js`, `app/tests/youtube.test.js`, `tests/backend/arrangements.test.ts`.
- **Changed code:** `separate.js` (`separateSource`, any of the six sources; `separateGuitar` unchanged), `scoreXml.js` (`clef` and `fifths` options, flats in flat keys), `VocalTab.jsx`.
- **No new app dependencies or assets.** The models are the guitar transcriber's.
- **Infrastructure:** a VM running the worker (Node 22, ffmpeg, yt-dlp, the Supabase service-role key). It is optional: without it, links still work as references and arranging from files is unaffected.

## Risks

- **YouTube's terms forbid downloading.** The server path is limited to a hand-kept list of team members, keeps no audio, and serves only the notes. It can be switched off by emptying `arranger_access` or stopping the worker. Anything public would need a different source of audio.
- **Accuracy.** Notes and chords are heard, not known; the arrangement is a draft to correct by ear. Words land only where a melody note was heard (on the test song, 162 of 205).
- **MMS aligner weights are CC BY-NC 4.0** (lyrics-first solo): acceptable for the course project, not for a commercial product.
- **Lyrics are copyrighted.** They are written only into the requesting user's private arrangement, as the audio-derived notes are.

## Non-goals

- **Transcribing the parts of an existing multi-part performance.** Basic Pitch can't reliably pull overlapping voices apart; the parts are arranged from the lead line and the chords instead.
- **Lyrics when arranging from a file on the device** (Whisper in the browser is a later step), and **a score editor** for fixing notes and words.
- **Public YouTube downloading**, or downloading in the browser.
- Per the v1-scope OUT list: computer-vision finger placement (F25), group/social features (F26), YouTube play-along scoring (F27), Changes mode (F38), piano.
