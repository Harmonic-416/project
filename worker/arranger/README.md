# Arranger worker

Arranges the YouTube links queued in `arrangement_job` (migration
`0011_arrangement_jobs.sql`) with the Vocal tab's own arranger
(`app/src/tabs/vocal/arrange/`), so a team member can paste a link
instead of finding the audio. One job at a time, oldest first:

1. `yt-dlp` fetches the video's best audio stream into a temporary folder;
2. `ffmpeg` decodes it (the browser's Web Audio does this in the app);
3. `arrangeAudio` — the same code the browser runs — isolates the singer,
   hears the melody and the chords, finds the beat and writes the parts,
   with the lyrics under the notes (below);
4. the MusicXML goes to `arrangements/<user>/<job>.musicxml`, the job is
   marked done, and the audio is deleted.

Stage and progress are written to the job as it goes; the app polls them.

## Setup (no root needed)

Node 22+, ffmpeg and yt-dlp on the PATH (static builds in `~/.local/bin`
are fine), and this repo checked out. Then:

```bash
worker/arranger/setup.sh
cat > ~/.config/harmonic-arranger.env <<'ENV'
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key>
WORKER_NAME=eduardo-vm
ENV
chmod 600 ~/.config/harmonic-arranger.env
worker/arranger/run.sh            # tmux session harmonic-arranger
tail -f ~/.local/state/harmonic-arranger.log
```

`run.sh` restarts the worker if it exits; add `@reboot <path>/run.sh` to
`crontab -e` to start it at boot. A job interrupted by a restart goes back
in the queue.

To try the pipeline without Supabase:

```bash
cd worker/arranger && npm run once -- <YouTube id | audio file> out.musicxml ttbb
```

## The new pipeline (off unless switched on)

Three switches in `~/.config/harmonic-arranger.env` turn on the
separation-first front end, the a cappella texture backing and the
lyrics-first solo (`config.js`). Each is off when unset: a worker without
them, and the browser (`arrangeFile`, which never runs the heavy models),
arrange exactly as before. The log's first lines say which pipeline runs
(`arranger: front end …, backing …, solo …`).

To turn it on, add these lines to `~/.config/harmonic-arranger.env` and
restart with `run.sh`:

```bash
ARRANGER_FRONT=separation
ARRANGER_TEXTURE=1
ARRANGER_SOLO=lyrics
```

To turn it off again, delete (or comment out) the three lines and run
`run.sh` again. They are independent: `ARRANGER_TEXTURE=1` alone changes
only the backing; `ARRANGER_FRONT=separation` alone only the front end.
`ARRANGER_SOLO=lyrics` needs `ARRANGER_FRONT=separation` (it reads the
singer's pitch from that front end) and is ignored, with a warning in the
log, without it.

- **`ARRANGER_FRONT=separation`**: one htdemucs_6s pass gives three
  stems: the singer, the bass, and the band without singer or drums. The
  tune comes from RMVPE, a pitch tracker for singing, on the singer at
  16 kHz, cut into notes by `app/src/tabs/vocal/arrange/pitch.js`;
  `ARRANGER_PITCH=fcpe` uses FCPE instead (also the fallback when RMVPE
  can't be downloaded), `ARRANGER_PITCH=none` Basic Pitch on the singer.
  The chords come from Basic Pitch on the band, with the bass stem naming
  the root (the whole song when the band is near silent, i.e. a cappella).
- **`ARRANGER_TEXTURE=1`**: the backing is written by
  `app/src/tabs/vocal/arrange/texture.js` (a bass line first, the upper
  parts on rhythm cells, block harmony in the final chorus only) instead
  of block chords.
- **`ARRANGER_SOLO=lyrics`**: when LRCLIB (the lookup the worker already
  does, below) has **synced** lyrics for the song and its track is this
  recording (durations within 3 s), each lyric line is force-aligned on the
  singer inside its LRCLIB time window with the MMS aligner
  (`forcedAlign.js`), and the solo is written one note per syllable, its
  pitch read off the singer's f0 (`lyricsFirst.js`,
  `app/src/tabs/vocal/arrange/solo.js`). It replaces the tracked tune only
  if the alignment clears `lyricsFirst.js`'s `SANITY` bars (at least 4
  lines, 60% of them aligned, 80% of syllables on a note); otherwise the
  tune and Whisper's word placement are kept as before. Whisper is skipped
  when the lyrics-first solo is used. The log says which path ran and why
  (`solo: lyrics-first (…)` / `solo: tracked tune (reason)`), and the job's
  `summary` records `solo`, `soloReason`, `frontEnd` and `backing`;
  `summary.lyrics` is `'aligned'` for a lyrics-first solo, and the Vocal tab
  says so under the score.

Chords are always heard from the audio: there is no licensed chord-sheet
API, so the bench's chord-sheet lookup (`bench/adapters/lookup.js`) stays
bench-only.

### Models and licences

All are downloaded once into `CACHE_DIR` (default
`~/.cache/harmonic-arranger`) from pinned Hugging Face revisions, and
fetched when the worker starts with the switch on, so the first job does
not wait for them:

| model | switch | size | licence | source (pinned in) |
|---|---|---|---|---|
| htdemucs_6s | always | 55 MB | MIT | `models.js` `SEPARATOR_URL` |
| RMVPE | `ARRANGER_FRONT=separation` | 186 MB | MIT | `models.js` `PITCH` (`Scicom-intl/rmvpe-onnx`) |
| FCPE | `ARRANGER_PITCH=fcpe` / fallback | 48 MB | MIT | `models.js` `PITCH` (`Scicom-intl/fcpe-onnx`) |
| MMS forced aligner (int8) | `ARRANGER_SOLO=lyrics` | 317 MB | **CC BY-NC 4.0** | `forcedAlign.js` `REVISION` (`onnx-community/mms-300m-1130-forced-aligner-ONNX`) |

The MMS aligner's weights are **non-commercial** (CC BY-NC 4.0): fine for
this course project, not for a commercial product. `MMS_ALIGN_MODEL=model`
picks the fp32 file (1.26 GB) instead.

### Known weak spots of the lyrics-first solo

- Under a quiet entry the f0 can follow the bass or a guitar in the vocal
  stem, so a few notes drop an octave or more.
- A few words are dropped in fast passages, and some syllables come out as
  tied sixteenths.
- When the beat tracker misreads an a cappella intro, that intro's rhythm
  is squeezed into too few bars.
- The forced alignment was never scored against a hand-timed real song.

## Lyrics

`songLyrics.js` looks up the song's published lyrics on
[LRCLIB](https://lrclib.net) (free, no key) by the video's artist and
track (yt-dlp knows them for music videos; otherwise they're guessed from
the title) while the audio downloads, and runs Whisper
(`WHISPER_MODEL`, default `onnx-community/whisper-small_timestamped`,
~250 MB, cached in `CACHE_DIR` on first use) on the separated vocals for
each word's time. `app/src/tabs/vocal/arrange/lyrics.js` lines the two up
(LRCLIB's synced line times first, Whisper within a line), splits the
words into syllables and puts them under the notes. If LRCLIB has nothing,
Whisper's words are used as heard; if lyrics fail altogether the
arrangement is still written, without words. The job's `summary.lyrics`
says which ('official', 'heard', 'aligned' — the lyrics-first solo above —
or null). Whisper adds ~40 s a song.

## Who can use it

Only users in `arranger_access`, kept by hand with the service role
(Supabase SQL editor):

```sql
insert into arranger_access (user_id, note)
select id, 'Harmonic team' from auth.users where email = 'someone@example.com';
```

Each may queue ten a day, two at a time (`arrangement_job_limits`).
YouTube's terms forbid downloading, so keep the list to the team; empty it
or stop the worker to switch the feature off.

## Speed

On a 16-core VM without a GPU, a 2½-minute song takes about two minutes,
most of it separating the vocals. Basic Pitch runs on TensorFlow.js's
WebAssembly backend (`setup.sh` installs it next to the app's
TensorFlow.js); `tfjs-node` needs AVX, which a Proxmox VM with the default
CPU type doesn't expose — set the VM's CPU type to `host` to allow it.

With all three switches on (measured on eduardo-vm, 16 vCPU without AVX,
2026-11-30, `npm run once`): "Till There Was You" (134 s) took 166 s
(separation 68 s, RMVPE 11 s, beats + MMS alignment 36 s, Basic Pitch on
band and bass 42 s), peak RSS 4.7 GB; a 158 s Weezer song took 191 s,
4.7 GB. The same song with the switches off took 154 s (131 s without
loading the models), 4.3 GB. So the new pipeline costs about 30 s and
0.4 GB more per song, and needs no AVX (everything runs on ONNX Runtime's
CPU kernels or TensorFlow.js wasm).

## Notes

- `register.js` / `hooks.js` let plain Node load the app's modules as Vite
  does (`@tonejs/midi`'s exports, `import.meta.env`).
- `onnxruntime-node` has no Intel-Mac build; there the worker falls back
  to the app's `onnxruntime-web`. It's pinned to the version
  transformers.js uses (`overrides` in package.json): two native ONNX
  Runtimes can't load in one process.
- yt-dlp now and then gets HTTP 403 from YouTube; downloads are retried
  three times.
- When YouTube changes and yt-dlp starts failing (HTTP 403, "confirm
  you're not a bot"), update it: `yt-dlp -U` for the standalone build.
