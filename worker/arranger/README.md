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
says which ('official', 'heard' or null). Whisper adds ~40 s a song.

## Agent

Off by default. With `ARRANGER_AGENT=1` and `ANTHROPIC_API_KEY` in
`~/.config/harmonic-arranger.env`, two model calls check the arrangement
before the parts are written (design:
`openspec/changes/add-vocal-arranger/agent-design.md`):

1. **Melody** (`claude-opus-5-5`, effort high): the heard tune and its
   words, as a draft on the beat grid, with what the transcriber doubted.
   The model may only propose bounded edits (octave shifts, ±2-semitone
   pitch fixes, merges, splits, drops, small retimes, syllable moves; no
   new notes); `app/src/tabs/vocal/arrange/agent/` applies them and checks
   the result (range, leaps, scale, edit budget, every word's syllables in
   order). Up to three tries with the failures fed back, then the plain
   tune.
2. **Chords** (`claude-sonnet-5-5`, effort medium): with the checked tune
   fixed, it picks among the recogniser's top chords per half-bar so the
   chords agree with the tune, and names the key; checked the same way
   (a held melody note is always a chord tone, few off-list or borrowed
   chords), else the plain chords.

The parts are then written as before. Any missing key, API error, refusal
or timeout falls back to the plain arrangement for that stage; the job
never fails because of the agent. Timeouts: 90 s a request
(`AGENT_CALL_MS`), 190 s an answer (a cut-off answer is asked for once
more, shorter), 4 min a stage; a request the stage stopped waiting for is
aborted. The job's `summary.agent` says what was checked and changed, the
spots it was unsure of, why a stage fell back (`reason`, `error`,
`failures`), and the tokens each request used (`usage.calls`).
`agent/client.js` is the only file that calls the API; it also logs each
request (model, tokens, seconds, stop reason) to the worker log.

What is sent: MIDI note numbers and grid positions, chord names and fit
scores, the scale, bar count and tempo, and the aligned lyric words (set
`AGENT_SEND_WORDS=0` to keep the words back; syllables are then placed by
`lyrics.js` as before). Never the audio, the title, the artist or the
video. Other settings: `AGENT_MELODY_MODEL`, `AGENT_HARMONY_MODEL`,
`AGENT_FALLBACKS=0` (no server-side fallback model on a refusal),
`AGENT_CALL_MS`. Cost, estimated from prompt sizes (not yet measured on a
real song): a 3-minute song (~300 notes, ~80 bars) sends ~55 k characters
to the melody model and ~50 k to the chord model (~15–20 k tokens each),
so ≈ $0.2–0.4 a song at the first attempt, up to ~$1 if every stage
needs all three; `usage.calls` gives the real numbers.

### Recording a song and tuning the prompts

Everything after step 2 is offline and free. From `worker/arranger/`,
with the key in the environment (`set -a; . ~/.config/harmonic-arranger.env;
set +a`, or `export ANTHROPIC_API_KEY=…`):

```bash
SONG=fixtures/<song>            # git-ignored: fixtures hold the song's lyrics
mkdir -p $SONG

# 1. Hear the song once (the models, ~2 min) and save what they heard; no agent yet.
ARRANGER_AGENT=0 ANALYSIS=$SONG/analysis.json npm run once -- <YouTube id | audio file> $SONG/baseline.musicxml solo_ttbb

# 2. The agent, live, saving every prompt and answer (melody.1.json, harmony.1.json, …).
AGENT_RECORD=$SONG AGENT_REPORT=$SONG/report.json npm run replay -- $SONG/analysis.json $SONG/agent.musicxml solo_ttbb --agent

# 3. Offline, as often as you like: the same run from the recording, every half-bar's chords listed.
npm run replay -- $SONG/analysis.json $SONG/agent.musicxml solo_ttbb --agent=$SONG --all-chords
(cd ../../app && AGENT_FIXTURES=../worker/arranger/$SONG npx vitest run tests/realSongAgent.test.js)
```

`replay` prints what the agent did against the plain arranger: every
melody edit (where, which note as it was, what, why), the refused edits
and gate failures of a stage that fell back, the spots it was unsure of,
and the chords half-bar by half-bar — `Chords: verified …; N of M
half-bars differ from the baseline`, then baseline beside agent for each
changed half-bar (`--all-chords`: every one), with the evidence and
reason. To hear the difference, upload `baseline.musicxml` and
`agent.musicxml` in the Vocal tab. `report.json` is what the job would
store as `summary.agent`.

`realSongAgent.test.js` checks the recording replays against today's
prompts, both gates pass, the parts have no voice out of range or
crossing (in `AGENT_VOICING`, default ttbb), and each gate passed at the
first attempt. Until it does:

1. read the `[code]` failures `replay` printed (the retry's prompt, with
   the feedback, is in `melody.2.json` / `harmony.2.json`);
2. change the system prompts in `app/src/tabs/vocal/arrange/agent/prompts.js`
   (or a bound in `schema.js` / a check in `verifyMelody.js` /
   `verifyHarmony.js`, if the model was right and the gate wrong — with a
   test in `melodyGate` / `harmonyGate` / `agentHardSong`);
3. `rm $SONG/melody.*.json $SONG/harmony.*.json` and run step 2 again
   (an old recording replayed against a changed prompt prints "recorded
   for a different prompt", and the test's first check fails);
4. when it passes, update the prompt snapshot (`cd ../../app && npx vitest
   run tests/agentOrchestrate.test.js -u`) and commit the code, never
   `fixtures/`.

### Turning it on for the worker

On the worker's machine, from the repo with this code checked out:

```bash
npm --prefix worker/arranger install --no-audit --no-fund   # @anthropic-ai/sdk
cat >> ~/.config/harmonic-arranger.env <<'ENV'
ARRANGER_AGENT=1
ANTHROPIC_API_KEY=<key>
ENV
worker/arranger/run.sh                                       # restarts the tmux session
grep 'agent:' ~/.local/state/harmonic-arranger.log | tail -1  # agent: on (claude-opus-5-5 for the melody, claude-sonnet-5-5 for the chords)
```

Queue one link from the app and check the job's notice says the melody
and chords were checked; `ARRANGER_AGENT=0` (and `run.sh`) turns it off.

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
