# Arranger agent: a reasoning pass over the heard melody, the chords and the parts

Design for a verified-melody-first arranger. The arranger today (`app/src/tabs/vocal/arrange/`)
is signal processing plus rules: Basic Pitch → `leadLine`/`tidy`/`snapToEighths`/`legato` →
`songChords` → `voiceSegments`/`blockChord`. This adds an explicit reasoning step in two
gated stages — **melody (with words) first, fixed as ground truth; then the chords against
it** — and leaves the parts deterministic. LLMs never author pitch or time numbers: they
*propose edits* from a closed vocabulary; deterministic code *applies* and *validates* them,
and falls back to today's output whenever a proposal fails the gate or the API is unavailable.

Runs on the worker only (`worker/arranger/`). The browser path is untouched.

---

## 1. Stage split

```
analysis  = { notes, chords, bars, words, profiles }          (onAnalysis, saved by `npm run once`)
   │
   ├─ draftMelody(analysis)                 deterministic   → MelodyDraft  (today's tune on the slot grid, words placed)
   ├─ [A] melody agent  (Opus 5.5)          LLM             → MelodyEdits
   │     applyMelodyEdits + verifyMelody    deterministic   → VerifiedMelody  (or the draft, as fallback) ── GATE
   ├─ harmonyCandidates(analysis, melody)   deterministic   → HarmonyInput  (top-k chords per half-bar, scale, baseline track)
   ├─ [B] harmony agent (Sonnet 5.5)        LLM             → HarmonyProposal
   │     verifyHarmony                      deterministic   → VerifiedHarmony (or songChords + estimateKey) ── GATE
   └─ [C] writeParts(melody, harmony)       deterministic   → arrangeSong's result + `agent` report
```

### 1a. Melody agent

Guarantees the tune and its words before anything else is decided. It sees the deterministic
draft (not raw Basic Pitch notes: the LLM reasons far better over a bar/beat grid than over
seconds) plus the raw evidence for the spots the draft may have got wrong.

**Input — `MelodyDraft`** (`app/src/tabs/vocal/arrange/agent/draft.js`, pure):

```jsonc
{
  "grid": { "beatsPerBar": 4, "slotsPerBeat": 4, "measures": 38, "bpm": 92 },
  "scale": [0, 2, 4, 5, 7, 9, 11],            // songScale(profiles, sung), or null
  "keyGuess": "C major",                       // estimateKey on the draft
  "notes": [                                   // tidy(snapToEighths(placeLine(leadLine(notes)))) + legato, in the song's own key
    { "id": "n0", "bar": 2, "beat": 1, "start": 16, "end": 20, "midi": 60, "amp": 0.62,
      "syllable": { "text": "Twin", "word": 0, "index": 0, "of": 2 } }   // from placeLyrics; absent when no word
  ],
  "words": [ { "id": 0, "text": "Twinkle", "start": 16, "end": 22, "syllables": ["Twin", "kle"] } ],  // aligned words on the grid
  "evidence": {                                // only what the draft threw away or doubted
    "dropped": [ { "start": 20, "end": 21, "midi": 72, "amp": 0.3, "why": "overtone" | "short" | "overlap" | "bleed" } ],
    "leaps": [ { "from": "n7", "to": "n8", "semitones": 14 } ],          // > 9 semitones between consecutive notes
    "outOfScale": ["n12", "n30"],
    "unwordedRuns": [ { "from": "n20", "to": "n24" } ],                   // ≥ 3 notes with no syllable while words exist
    "wordsUnplaced": [5, 6]                                               // word ids placeLyrics found no note for
  }
}
```

`start`/`end` are sixteenth slots from bar 1 (as in `arrangeSong`); `bar`/`beat` are derived
for readability and are *not* read back. Pitches are the recording's (before `bestShift`).

**Output — `MelodyEdits`** (the LLM's only product; JSON schema enforced with structured outputs):

```jsonc
{
  "edits": [
    { "op": "shift_octave", "id": "n8", "octaves": -1, "reason": "n7→n8 leaps a 9th up and back; an overtone", "confidence": 0.9 },
    { "op": "merge", "ids": ["n14", "n15"], "reason": "same word, a wobble", "confidence": 0.8 },
    { "op": "split", "id": "n20", "at": 86, "midi_after": 62, "reason": "two syllables 'lit-tle' on one held note", "confidence": 0.6 },
    { "op": "drop", "id": "n31", "reason": "guitar bleed between phrases", "confidence": 0.7 },
    { "op": "retime", "id": "n5", "start": 36, "end": 40, "reason": "onset a sixteenth late", "confidence": 0.6 },
    { "op": "set_pitch", "id": "n12", "midi": 65, "reason": "F# heard, F in the scale; a scoop", "confidence": 0.5 },
    { "op": "assign_syllable", "id": "n21", "word": 9, "index": 1, "reason": "…", "confidence": 0.8 },
    { "op": "clear_syllable", "id": "n22", "reason": "…", "confidence": 0.8 }
  ],
  "unsure": [ { "ids": ["n40", "n41"], "note": "could be the backing singer, not the lead" } ],
  "summary": "Fixed two octave errors in the chorus; words line up except bar 20."
}
```

Op constraints (enforced by the applier; a violation is a gate failure, see §3):
`shift_octave` ±1 or ±2 only; `set_pitch` within ±2 semitones of the draft pitch (anything
larger must be an octave op); `retime` moves an edge at most 2 slots and never past a
neighbour; `split.at` strictly inside the note, `midi_after` within ±2 of the note's pitch or
omitted; `merge` only consecutive ids; **no `insert`** — the model may not add a note nobody
heard. Every op has `reason` and `confidence` 0–1.

**Output after the gate — `VerifiedMelody`**: the draft's notes with edits applied, each note
`{ id, start, end, midi, lyric?: { text, syllabic }, confidence }` (confidence = 1 for untouched
notes, the op's confidence for edited ones, min over ops), plus `{ status: 'verified' | 'fallback',
attempts, applied: [...edits with bar/beat], rejected: [...], unsure: [...], hash }`. `hash` is a
SHA-256 of `notes` serialized; every later stage asserts it (§2).

### 1b. Harmony agent

Reasons about the chords **with the melody fixed and read-only**. It is a *re-ranker with a
conscience*, not a chord recogniser: the candidates come from the beat profiles; the LLM picks
among them so the chords agree with the tune, names the key, and explains.

**Input — `HarmonyInput`** (`agent/harmonyInput.js`, pure):

```jsonc
{
  "grid": { "beatsPerBar": 4, "measures": 38, "halfBars": 76 },
  "scale": [0, 2, 4, 5, 7, 9, 11],
  "keyCandidates": [ { "name": "C major", "tonic": 0, "minor": false }, { "name": "A minor", "tonic": 9, "minor": true } ],
  "melody": [ { "bar": 3, "half": 0, "notes": [ { "beat": 1, "pc": 0, "name": "C", "held": 4, "syllable": "Twin", "strong": true } ] } ],
  "halfBars": [
    { "bar": 3, "half": 0, "baseline": "C",                     // songChords' pick (today's answer)
      "candidates": [ { "chord": "C", "fit": 0.91 }, { "chord": "Am", "fit": 0.74 }, { "chord": "F", "fit": 0.52 } ],  // top 3 by chordEmission with the scale bonus
      "melodyPcs": [0, 7] }
  ],
  "vocabulary": ["C", "Cm", "C7", "Cmaj7", "Cm7", "Csus2", "Csus4", "C#", …]   // TEMPLATES ids + null
}
```

**Output — `HarmonyProposal`**:

```jsonc
{
  "key": { "name": "C major", "tonic": 0, "minor": false, "reason": "phrases end on C over C; no G# anywhere" },
  "halfBars": [
    { "bar": 3, "half": 0, "chord": "C", "evidence": "band" | "melody" | "progression", "reason": "…", "confidence": 0.9,
      "melodyTone": null | "passing" | "suspension" | "anticipation" | "pedal" }
  ],
  "unsure": [ { "bar": 20, "half": 1, "note": "F or Dm; the bass is buried" } ],
  "summary": "…"
}
```

**Output after the gate — `VerifiedHarmony`**: `{ status, key, track: beatChords[] }` (one chord per
beat, as `songChords` returns, so `arrangeSong`'s remaining code needs nothing new), plus the
report fields. Chords change at bar lines and half-bars only — the proposal is per half-bar by
construction.

### 1c. Parts: deterministic, no LLM

**Recommendation: the parts stage stays `voiceSegments` / `blockChord` unchanged, with no LLM.**

- Voice-leading is already a solved search problem here: the Viterbi pass encodes range,
  order, no crossing, bass on the root, complete chords, no doubled 3rd/7th, smooth motion, no
  parallel 5ths/8ves. An LLM can't out-search it and can't be trusted with the pitch
  arithmetic it would need to try.
- Everything the user asked for — "parts follow the music correctly" — is a function of the two
  inputs the parts stage consumes. Fix the melody and the chords and the parts follow.
- The only thing an LLM could add is taste (where the backing breathes, a doubling choice), and
  that is a later, optional step (§7 Phase 5) expressed as *hints over options the code already
  has* (`followTune`, `everyBar`, rests where the soloist rests), never as pitches.

A deterministic `checkParts(result)` (`agent/partsCheck.js`) runs after writing and records
counts (out-of-range notes, crossings, parallel 5ths/8ves, strong beats missing root or third)
into the `agent` report. It is a report, not a gate: the Viterbi output is already the best
available, and failing it would have nothing better to fall back to.

---

## 2. Deterministic vs LLM: propose / apply / validate

| Concern | Who | Where |
|---|---|---|
| Note pitches, onsets, durations, slots | deterministic only | `arrange.js`, `agent/draft.js`, `agent/applyEdits.js` |
| Choosing *which* notes are wrong and how (octave, merge, split, drop, retime, ±2 pitch, syllable) | LLM proposes, code applies | `agent/melodyAgent.js` → `agent/applyEdits.js` |
| Validating the melody | deterministic | `agent/verifyMelody.js` |
| Chord candidates and fit scores | deterministic (`chordEmission` with the scale bonus) | `agent/harmonyInput.js` |
| Picking a chord per half-bar and the key, with reasons | LLM proposes | `agent/harmonyAgent.js` |
| Validating chords against the melody | deterministic | `agent/verifyHarmony.js` |
| Voicing the parts | deterministic | `arrange.js` (unchanged) |
| Human-readable notes / unsure spots | LLM text, passed through verbatim but length-capped | report |

Rules every validator enforces:

- **Immutability after the gate.** `VerifiedMelody.hash` is computed once; `harmonyInput`,
  `verifyHarmony` and `writeParts` recompute and assert it. A mismatch throws (a programming
  error, not a fallback).
- **The applier is total and order-independent.** Edits are applied from the *draft* every
  attempt (never cumulatively), in a fixed order: drop → merge → split → shift_octave → set_pitch
  → retime → syllables. An op whose target id no longer exists (dropped/merged earlier) is
  rejected with a reason, not silently skipped. Rejections are gate failures.
- **No numbers originate in the model** except within the bounded op fields above and the
  chord-name/key enums. Structured outputs (`output_config.format`, JSON schema with `enum`s for
  `op`, `chord`, `evidence`, `melodyTone`; `additionalProperties: false`) reject anything else
  before our code sees it.

---

## 3. The gate: what "verified" means, and what happens when it fails

### verifyMelody(draft, applied, words) → { ok, failures: [{ code, ids, message }] }

Codes (all must pass):

| Code | Check |
|---|---|
| `structure` | notes sorted, non-overlapping, each ≥ 1 slot, within `[0, measures·perBar)`, ids unique |
| `ops` | every op applied; none rejected by the applier's bounds |
| `range` | total span ≤ 22 semitones **and** 95 % of sung duration within 19 semitones (a lead vocal; `bestShift`+`reach` still run afterwards as a belt). Where the draft itself fails a bound (octave errors or bleed left in it), the edits may not make that bound worse: a partial fix beats the draft the fallback would keep *(amended 2026-11-28: the absolute check refused partial fixes and even an empty answer)* |
| `leaps` | no consecutive leap > 12 semitones that the draft did not already have (edits may only remove octave errors, not create them) |
| `scale` | duration on pitches outside `scale` not greater than the draft's (`set_pitch` must move toward the scale) |
| `budget` | dropped ≤ 15 % of notes, `set_pitch` ≤ 10 %, total ops ≤ 40 % — a rewritten melody is a hallucinated one |
| `lyricsRoundTrip` | for each word with syllables on notes: syllables in index order on consecutive notes, concatenation equals the word's syllables, no note carries two; a word's notes lie within `[word.start − 1, nextWord.start)` on the grid |
| `lyricsCoverage` | words placed ≥ min(`drafted`, 85 % of words that overlap any note) − 2; skipped when `words` is null (a draft under 85 %, 162 of 205 on the test song, may lose two words like any other) |
| `countSanity` | notes with a syllable ≤ notes; syllables placed ≤ Σ syllables of words |

### On failure

1. The failures are rendered as a feedback block (`"Your edits were rejected: …"`) and the model
   is called again with the **same draft** plus the feedback (not with the broken result) —
   up to **3 attempts total**.
2. Still failing → `status: 'fallback'`, melody = the draft (today's path), the failures kept
   in the report so the UI can say "checked, but the fixes couldn't be confirmed".
3. API error, timeout (per request 90 s, `AGENT_CALL_MS`; per answer 190 s, room for the client's one
   shorter-answer retry; per stage overall 4 min; a request the stage stopped waiting for is aborted),
   refusal, unparsable output → same fallback, `reason: 'api' | 'timeout' | 'refusal' | 'parse'`, the
   error text kept in the report as `error`.

### verifyHarmony(input, proposal, melody)

| Code | Check |
|---|---|
| `complete` | one entry per half-bar, `chord` in `vocabulary` or null |
| `keyInScale` | the key's pitch classes ⊆ `scale` (so the real decision is major vs relative minor vs mode); with `scale` null, accept `estimateKey` only |
| `melodyStrong` | on each half-bar, a melody note sounding on its first beat **held ≥ a beat** must be a chord tone — no exceptions; one held < a beat may be a non-chord tone only with `melodyTone` set; non-chord strong beats ≤ 25 % overall |
| `melodyNever` | a chord must not contain a pitch class a semitone from a melody note held ≥ a beat from the half-bar's first beat, or held longer than a beat anywhere in it (e.g. Fmaj7 under a held E is fine, F under a held E is not). A note of a beat or less coming in after the first beat is a passing or neighbour tone and may rub *(amended 2026-11-28: applied to every quarter note, it refused the band's own G under a B–C run, and no chord at all could pass a half-bar of B then C)* |
| `evidence` | `chord` is in the half-bar's `candidates`, **or** `evidence: 'melody'` and the melody's strong note is its root or third, **or** `evidence: 'progression'` and both neighbouring half-bars are the same or a diatonic chord that resolves to it; off-candidate picks ≤ 20 % of half-bars |
| `borrowed` | chord tones outside `scale` ≤ 15 % of half-bars, each with a reason |
| `changes` | chord changes only at half-bar boundaries (guaranteed by shape) |

Fallback after 3 attempts or an API failure: `songChords` track + `estimateKey`, `status: 'fallback'`.

---

## 4. Where it runs, which models, what leaves the machine

**Worker only.** The Anthropic key lives in `~/.config/harmonic-arranger.env` as
`ANTHROPIC_API_KEY`, read by `worker/arranger/agent/client.js`. Nothing under `app/src/` imports
`@anthropic-ai/sdk`; the pure agent code there (`agent/*.js`) is prompt rendering, applying and
validating, and it takes the model as an injected async function so vitest and the browser build
never see a client. The browser arranger (`arrangeFile`) passes no `agent` option and is unchanged.

**Models** (ids are the current ones; override with `AGENT_MELODY_MODEL` / `AGENT_HARMONY_MODEL`):

| Step | Model | Why | Tokens / cost per 3-min song |
|---|---|---|---|
| Melody | `claude-opus-5-5`, `output_config.effort: 'high'` (adaptive thinking is on by default; set effort explicitly — the default is `medium`) | The gate everything rests on; octave/bleed/syllable judgement over ~300 notes is the hardest reasoning here, and Opus's $4/$20 is affordable at this volume | measured on the synthetic 313-note song (`agentHardSong.test.js`): ≈ 56 k characters in (≈ 15–20 k tokens; the first estimate of 9 k was low) + thinking and ≤ 3 k out ≈ $0.15–0.25; more with retries; 30–90 s hoped, unmeasured |
| Harmony | `claude-sonnet-5-5`, effort `medium` | Choosing among 3 scored candidates per half-bar with a melody constraint is bounded; Sonnet is half the price and faster; promote to Opus by env if real songs show it needed | ≈ 49 k characters in for 78 bars (≈ 15 k tokens) + one entry per half-bar out (≈ 150 entries; reasons kept to a few words so the answer fits `max_tokens` with thinking) ≈ $0.05–0.10; 15–40 s |
| Parts review (Phase 5, optional) | `claude-haiku-5-5` | Prose over a numeric report | ≈ $0.002 |

Call shape (worker, plain JS, SDK `@anthropic-ai/sdk`): `client.messages.create({ model, max_tokens: 16000,
output_config: { effort, format: { type: 'json_schema', schema } }, system: [{ type: 'text', text: SYSTEM,
cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: userText }] }, { timeout: 90_000 })`.
Check `stop_reason` (`refusal` → fallback; `max_tokens` → one retry with the feedback "answer
shorter") before reading `content`. For Opus, pass `betas: ['server-side-fallback-2026-07-01'],
fallbacks: 'default'` via `client.beta.messages.create` so a false-positive refusal reroutes
instead of failing. The system prompts are frozen strings so the cache hits across jobs; the
song goes in the user turn. Budget: ten jobs/user/day × ≈ $0.35 worst case is well under a
dollar a day per user; log `usage` per call into the report (`usage.calls`: step, model, tokens in/cached/out, seconds, stop reason; each job's own, though the hooks live as long as the worker). The real numbers come with task 4.6.

**What is sent — and what is not.**

- Sent: MIDI numbers and slot numbers; the aligned **lyric words** (the words that will be
  written into the user's private score anyway); chord names and fit scores; the scale; bar
  count and BPM. Plain text/JSON, a few kilobytes.
- Not sent: any audio or spectral data; the file; `profiles` (chroma); the title, artist, channel
  or YouTube id. Leaving the title out is deliberate: the agent must reason from the evidence
  heard, not recall a well-known song's chords or lyrics from memory, which would silently
  replace *this recording* with *the model's memory of the song* and unground the verification.
- Concern to flag: lyrics are copyrighted text, and sending them to a third-party API is a new
  processing step the proposal's risk section doesn't list. It's the same words the worker
  already fetches from LRCLIB and writes into the user's private file, sent under Anthropic's
  standard API terms (not used for training; 30-day retention). Record it in `proposal.md`'s
  Risks, and add `AGENT_SEND_WORDS=0` to run the melody agent on notes alone (syllable ops
  disabled) if the team wants to be conservative.

---

## 5. Integration

### Code layout

| Path | Role |
|---|---|
| `app/src/tabs/vocal/arrange/agent/schema.js` | JSON schemas for `MelodyEdits` and `HarmonyProposal` (used by structured outputs **and** by the validators); `EDIT_OPS`, bounds constants |
| `app/src/tabs/vocal/arrange/agent/draft.js` | `draftMelody(analysis, { voicing… })` → `MelodyDraft` + the grid closure (`origin`, `toSlot`, `toBeats`) — the first half of today's `arrangeSong`, extracted |
| `app/src/tabs/vocal/arrange/agent/applyEdits.js` | `applyMelodyEdits(draft, edits)` → `{ notes, applied, rejected }` |
| `app/src/tabs/vocal/arrange/agent/verifyMelody.js` | the §3 melody gate; `melodyHash(notes)` |
| `app/src/tabs/vocal/arrange/agent/harmonyInput.js` | `harmonyCandidates(analysis, verifiedMelody, grid)` — top-3 per half-bar from `chordEmission` (export a `scaleBonus(scale)` helper from `arrange.js` so the bonus is the same one `songChords` uses) |
| `app/src/tabs/vocal/arrange/agent/verifyHarmony.js` | the §3 harmony gate; `toBeatTrack(proposal, grid)` |
| `app/src/tabs/vocal/arrange/agent/prompts.js` | `renderMelodyPrompt(draft, feedback?)`, `renderHarmonyPrompt(input, feedback?)`, the two frozen system prompts; pure string functions |
| `app/src/tabs/vocal/arrange/agent/orchestrate.js` | `arrangeWithAgent(analysis, options)` — the loop in §1, async; takes `options.agent = { melody: async (prompt, schema) => json, harmony: async (prompt, schema) => json, onStage? }` |
| `app/src/tabs/vocal/arrange/agent/partsCheck.js` | `checkParts(result, voices)` → counts |
| `app/src/tabs/vocal/arrange/agent/mockModel.js` | `scriptedModel([...responses])`, `recordingModel(real, dir)`, `replayModel(dir)` — test and fixture plumbing, no SDK |
| `app/src/tabs/vocal/arrange/arrange.js` | refactor only: `arrangeSong` = `draftMelody` → `writeParts`; new exported `writeParts({ melody, track, key?, grid, voices… })` holding today's lines 684–747; `arrangeSong`'s signature and output unchanged (existing tests stay green) |
| `app/src/tabs/vocal/arrange/pipeline.js` | `STAGES` gains `melody_check` ('Checking the melody', 0.04 / 0.03) and `harmony_check` ('Checking the chords', 0.03 / 0.03) after `beats`, `isolate` trimmed by 0.07 / 0.06; `arrangeAudio` calls `options.agent ? arrangeWithAgent(analysis, { ...options, onStage: stage }) : arrangeSong(analysis, options)` |
| `worker/arranger/agent/client.js` | the only file importing `@anthropic-ai/sdk`; `agentHooks({ log })` → `{ melody, harmony }` or `null` when `ARRANGER_AGENT !== '1'` or no key; timeouts, `usage` logging, error → thrown `AgentUnavailable` which `orchestrate` turns into fallback |
| `worker/arranger/worker.js`, `arrange-once.js`, `replay.js` | pass `agent: hooks`; `summary.agent = result.agent`; `replay.js` gains `--agent` (live), `--agent=<fixtureDir>` (replayModel), `AGENT_RECORD=<dir>` |
| `worker/arranger/package.json` | add `@anthropic-ai/sdk` |
| `app/src/tabs/vocal/components/ArrangePanel.jsx`, `VocalTab.jsx` | pass and show `agent` (below) |

### arrangeAudio / arrangeSong / replay

- `arrangeAudio` keeps its contract; `agent` is a new optional hook like `lyrics`. With no hook
  (browser, or worker with the flag off) the code path is byte-for-byte today's.
- `arrangeWithAgent` returns `arrangeSong`'s result plus `agent` (below). On *any* agent
  failure it still returns — `status: 'fallback'` per stage — so `worker.js` needs no new error
  handling; only `AgentUnavailable` thrown *before* the first call (no key) short-circuits to
  plain `arrangeSong`.
- `replay.js` is the dev loop: `npm run replay -- song.json out.musicxml solo_ttbb --agent`
  re-runs only the agent stages from a saved analysis (no models, ~1 minute, ≈ $0.15).
  `AGENT_RECORD=fixtures/song` saves each prompt/response pair; `--agent=fixtures/song` replays
  them offline and deterministically (warning when the prompt has changed since the recording).
  It prints every melody edit and the chords half-bar by half-bar, baseline beside verified
  (`worker/arranger/agent/compare.js` over `arrangeWithAgent`'s `onDetail`, which carries each
  stage's uncapped outcome; `--all-chords` for every half-bar). Recipe: README "Agent".
- Feature flag: `ARRANGER_AGENT=1` in the worker env. Default off until Phase 4 ships.

### The `agent` result field (and `summary.agent` in `arrangement_job`, jsonb — no migration)

```jsonc
"agent": {
  "enabled": true,
  "models": { "melody": "claude-opus-5-5", "harmony": "claude-sonnet-5-5" },
  "melody":  { "status": "verified", "attempts": 2, "edits": 7,
               "changes": [ { "bar": 12, "beat": 3, "what": "moved down an octave", "why": "…" } ],
               "unsure":  [ { "bar": 20, "beat": 1, "note": "could be the backing singer" } ] },
  "harmony": { "status": "verified", "attempts": 1, "key": "C major",
               "changes": [ { "bar": 20, "half": 1, "from": "F", "to": "Dm", "why": "the tune holds D" } ],
               "unsure":  [ { "bar": 31, "half": 0, "note": "F or Dm" } ] },
  "parts":   { "outOfRange": 0, "crossings": 0, "parallels": 2, "incompleteStrongBeats": 1 },
  "usage":   { "inputTokens": 15820, "outputTokens": 4210, "seconds": 74,
               "calls": [ { "step": "melody", "model": "claude-opus-5-5", "inputTokens": 9100, "cachedTokens": 800, "outputTokens": 2900, "seconds": 41.2, "stop": "end_turn" } ] }
}
```

`changes`/`unsure`/`failures` are capped at 30 entries each and 160 characters per note before storage (`summary` and `error` too); a stage that fell back also carries `reason`, `error` and `failures`.
UI: `ArrangePanel.openJob` passes `agent: s.agent`; `VocalTab.handleArranged` stores it on
`arrangement`; the notice paragraph adds one sentence — "The melody and chords were checked by
Harmonic's arranger agent (2 fixes to the tune, 1 to the chords)" or "… checked, but its fixes
couldn't be confirmed, so the plain arrangement is shown" — and, when `unsure` is non-empty, a
`<details>` "Spots to listen to" listing `Bar 20, beat 1: could be the backing singer`. Nothing in
the score itself changes shape; an optional later touch is a MusicXML `<direction><words>?</words>`
at each unsure bar.

---

## 6. Testing plan (vitest, `app/tests/`)

Fixtures and helpers live in `app/tests/agentFixtures.js`: the existing `twinkle()` builder
(lift from `arrange.test.js` into the shared helper) plus `twinkleDraft()` = `draftMelody(twinkle())`.
No test touches the network; `scriptedModel` returns canned JSON in order and records the prompts
it received so tests can assert feedback text.

**`melodyGate.test.js`**
- *Golden: wrong octave.* Twinkle with note 7 at +12. Script: `shift_octave n7 −1`. Expect
  `status 'verified'`, attempts 1, final tune equals `TWINKLE`, `confidence` on n7 = the op's.
- *Golden: syllable/note mismatch.* "yesterday" over one note (today's path writes the whole word
  on it). Script 1: `assign_syllable` putting "day" on a note belonging to the next word → gate
  fails `lyricsRoundTrip`; assert the second prompt contains the failure code; script 2 correct
  (`split` + two assigns) → verified at attempt 2.
- *Bounds.* `set_pitch` by 5 semitones, `retime` past a neighbour, `shift_octave` of 3, unknown id,
  an `insert` op (schema rejects) → each a rejection with its code; after 3 scripted bad answers
  → `status 'fallback'`, melody deep-equals the draft.
- *Budget.* 50 % drops → `budget` failure.
- *Round trip.* `applyMelodyEdits(draft, [])` equals the draft; `arrangeSong(twinkle())` equals
  `writeParts(draftMelody(twinkle()) …)` — the refactor changed nothing.
- *Hash.* mutate a note after verification → `harmonyCandidates` throws.

**`harmonyGate.test.js`**
- *Golden: clash.* Half-bar with candidates `[F .91, Dm .80]`, melody holds D a whole beat on
  the downbeat. Script 1: `F` → `melodyStrong` failure; script 2: `Dm`, `evidence 'melody'` →
  verified, and `toBeatTrack` gives Dm on all beats of that half-bar.
- *Semitone rub.* Melody holds E a whole beat; proposal `Fmaj7` is accepted (E is a chord tone),
  proposal `F` fails `melodyStrong`, and a proposal `Dm` under a held C# fails `melodyNever`.
- Key outside scale (`E major` for a C-scale song) → `keyInScale`; relative minor accepted.
- Off-candidate pick without `evidence` → `evidence` failure; with `'progression'` and
  neighbours agreeing → accepted; > 20 % off-candidate → failure.
- Fallback equals `songChords(...)` + `estimateKey(...)` exactly.

**`agentOrchestrate.test.js`**
- Full `arrangeWithAgent(twinkle(), { agent: scriptedModel(...) })` → result passes every
  assertion `arrange.test.js` makes of `arrangeSong` (import the shared checks), `agent.melody.status`
  and `agent.harmony.status` verified, `summary` fields present.
- Melody hook throws `AgentUnavailable` → result deep-equals `arrangeSong(twinkle())` with
  `agent.melody.status 'fallback'`, harmony still attempted.
- Hook never resolves → orchestrate's own timeout → fallback (use `vi.useFakeTimers`).
- Prompt snapshot: `renderMelodyPrompt(twinkleDraft())` contains no title/artist and no
  `profiles`; `toMatchSnapshot` so prompt edits are deliberate.

**A harder synthetic song.** `agentHardSong.test.js` over `agentFixtures.js`'s `hardSong()` (46 or
78 bars in G: octave errors, guitar bleed in the rests — one carrying a syllable —, multi-syllable
words held on one note, a hummed section, a word with no note, quarter-note passing tones a
semitone from the chord, and a null scale without profiles): the evidence names each fault, the
prompts stay ≈ 180 characters a note, and the right answers pass both gates at the first attempt.

**Real songs.** `worker/arranger/fixtures/<song>/` holds `analysis.json` (from `npm run once` with
`ANALYSIS=`) and recorded `melody.N.json` / `harmony.N.json`. `npm run replay -- … --agent=fixtures/<song>`
is the offline end-to-end; a `realSongAgent.test.js` guarded by `process.env.AGENT_FIXTURES`
runs it and asserts the gates pass and `checkParts` reports zero range/crossing faults. Keep
fixtures out of git if the team prefers (lyrics inside); `.gitignore` them and document the
recording command in `worker/arranger/README.md`.

---

## 7. Phased plan

Each phase is independently buildable and testable; `npm test` in `app/` must stay green after
every one. Nothing in `app/src/tabs/vocal/` outside `arrange/` is touched until Phase 4.

**Phase 1 — melody gate + mocked harness (no API, no worker changes)**
1. `agent/schema.js`: `MelodyEdits` JSON schema, op enum, bounds constants.
2. Refactor `arrange.js`: extract `draftMelody` (grid closure, `placed`, `placeLyrics` moved
   before the shift — it is pitch-independent) and `writeParts`; `arrangeSong` composes them.
   Run `arrange.test.js`, `lyrics.test.js` unchanged.
3. `agent/draft.js` (`MelodyDraft` with ids, bar/beat, evidence lists), `agent/applyEdits.js`,
   `agent/verifyMelody.js` (+ `melodyHash`).
4. `agent/prompts.js` for the melody step; `agent/mockModel.js` (`scriptedModel`).
5. `agent/orchestrate.js` with the melody loop only (harmony = today's `songChords`).
6. `app/tests/agentFixtures.js`, `melodyGate.test.js`, the melody half of `agentOrchestrate.test.js`.

**Phase 2 — live melody agent on the worker**
7. `worker/arranger/agent/client.js` (`@anthropic-ai/sdk`, structured outputs, timeouts, usage log,
   `AgentUnavailable`), `ARRANGER_AGENT` flag, `agentHooks`.
8. `pipeline.js`: `agent` option, the two `STAGES`, dispatch to `arrangeWithAgent`.
9. `replay.js --agent`, `AGENT_RECORD`, `--agent=<dir>` (`recordingModel`/`replayModel`);
   `arrange-once.js` and `worker.js` pass hooks; `summary.agent`.
10. Record one real song's fixtures; tune the melody prompt against `verifyMelody` until it
    verifies at attempt 1 on it. README section "Agent".

**Phase 3 — harmony agent**
11. Export `scaleBonus` from `arrange.js`; `agent/harmonyInput.js`, `HarmonyProposal` schema,
    `agent/verifyHarmony.js` (+ `toBeatTrack`), harmony prompt.
12. Orchestrate: harmony step between the gate and `writeParts`; `harmonyGate.test.js`; the
    harmony half of `agentOrchestrate.test.js`; `agent/partsCheck.js` and its report field.
13. Live on the worker; fixtures for the same real song; compare the chord track with today's.

**Phase 4 — surface it**
14. `ArrangePanel.jsx` / `VocalTab.jsx`: `agent` on the arrangement, the notice sentence, the
    "Spots to listen to" details. (Coordinate: `VocalTab.jsx` has uncommitted sheet-music changes
    from another task — land this as a small, separate commit on top of theirs.)
15. `proposal.md` Risks (lyrics to the API), `tasks.md` section 4, spec delta scenario "The
    melody and chords are checked before the parts are written". Flip `ARRANGER_AGENT=1` on
    eduardo-vm.

**Phase 5 — optional, only if real songs ask for it**
16. Parts hints (Haiku/Sonnet): per-section `{ breathe: [bars], restateEveryBar: bool }` over
    existing options, validated trivially; prose review of `checkParts` for the notes list.
