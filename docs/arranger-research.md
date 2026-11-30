# Song → a cappella arrangement: research, three strategies, and a benchmark

*2026-11-15 · branch `exp/arranger-bench` · harness in `worker/arranger/bench/`*

This document has three jobs:

1. Survey the state of the art (2023–2026) for each stage of turning a recording into an a cappella arrangement.
2. Choose **three distinct strategies** to prototype on three branches.
3. Describe the **shared benchmark** that a judge uses to compare those branches, and give its baseline numbers for the arranger on `harmonic/main`.

Ground rules for anyone working from this doc:

- Every external claim carries a link.
- "Unverified" means the source could not be confirmed.
- Numbers I estimated myself are marked *(est.)*.

---

## 0. Where we start (harmonic/main @ 8054fc0)

`app/src/tabs/vocal/arrange/pipeline.js` (the worker runs the same code through `worker/arranger/`) runs these stages:

| Stage | What it does now | Code |
|---|---|---|
| isolate | htdemucs_6s ONNX (fp16 weights, 55 MB, 7.8 s windows); keeps **vocals** only | `guitar/song/transcribe/separate.js` |
| melody | Spotify **Basic Pitch** (TF.js, wasm backend) on the vocal stem, `dropBleed`, then `leadLine` cuts it to one line | `refineWithBasicPitch.js`, `bleed.js`, `arrange.js` |
| words | Whisper-small (transformers.js) plus LRCLIB, placed under notes | `worker/arranger/songLyrics.js`, `lyrics.js` |
| harmony | Basic Pitch on the **full mix** → beat-synchronous chroma → template matching plus HMM (`recognizeChords`), then re-heard in `songChords` with the tune and a major-scale prior, changing only at bars and half-bars | `chords.js`, `arrange.js` |
| beats | Beat This! small ONNX | `beats.js` |
| arrange | Tune into one part (`bestShift`, `reach`); backing in block harmony (SATB/TTBB/TB, Viterbi over voicings) or, for `solo_ttbb`, **close-position root-position block chords** (`blockChord`) on "oo"/"ah", restated every bar | `arrange.js` |

Known weaknesses:

- **Melody:** noisy (chopped 16ths, rests, octave errors).
- **Chords:** nearly flat full-mix chroma on rock recordings; confusion with relative minors.
- **Backing:** static block chords; no bass idiom.

The benchmark below measures all three. It also found two problems nobody had listed:

- `blockChord` moves every voice in parallel. Parallel fifths and octaves are everywhere in `solo_ttbb`.
- `partXml` writes chord symbols with no `<offset>`. A chord change under a held or resting melody note is drawn at the next note instead, so symbols pile up after long notes and rests.

---

## 1. Research survey

### 1.1 Source separation

| Model | Quality (MUSDB18-HQ) | License (code / weights) | ONNX / JS | CPU |
|---|---|---|---|---|
| **HTDemucs v4** (`htdemucs`, `_ft`, `_6s`) | 9.0 dB avg; vocals ≈ 9.4 ([Rouard et al., ICASSP 2023](https://arxiv.org/abs/2211.08553); [Wang et al. 2024](https://arxiv.org/html/2409.04702v1)) | MIT / "weights license not clear"; `_6s` trained on a Meta-internal set; piano stem "a lot of bleeding" ([demucs README](https://github.com/adefossez/demucs)) | [unblend](https://huggingface.co/Ryan5453/unblend) (`htdemucs_fp16/6s`), [demucs.onnx](https://github.com/sevagh/demucs.onnx); **what we already run** | ≈1.5× track length in PyTorch CPU (README). Ours: **0.6× real time** on the 16-thread i9 (bench below) |
| **BS-RoFormer** | 9.8 dB avg without extra data; SDX23 winner; vocals 11.5 / 12.8 with extra data, 93M params ([Lu et al. 2023](https://arxiv.org/abs/2309.02612); [Wang et al.](https://arxiv.org/html/2409.04702v1)) | Reference code MIT ([lucidrains](https://github.com/lucidrains/BS-RoFormer)); community checkpoints vary; unblend's `bs_roformer_sw` is **CC BY-NC-SA** | No official ONNX | Heavy; no CPU timing published |
| **Mel-Band RoFormer** (Kim vocal, viperx 1297…) | Vocals 12.1–13.3 dB ([Wang et al.](https://arxiv.org/html/2409.04702v1)); community 12.6–12.9 self-reported ([python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator)) | Kim repo has no license; unblend labels it **CC BY-NC-SA** | unblend `melband_roformer_kim_fp16.onnx` | 8 s chunks; slower than HTDemucs (unverified) |
| **MDX-Net (UVR)**, e.g. `Kim_Vocal_2.onnx` | SDR unverified | UVR says MIT; per-model license unclear | **Natively ONNX**, 66.8 MB ([mirror](https://huggingface.co/datasets/SayanoAI/RVC-Studio/tree/main/MDXNET)) | Light (STFT-mask) |
| **SCNet** | 9.0 dB; CPU time 48% of HTDemucs ([Tong et al., ICASSP 2024](https://arxiv.org/abs/2401.13276)) | — | No ONNX | Fastest on paper |
| Spleeter / Open-Unmix | Vocals 6.6–6.9 dB ([JOSS 2020](https://joss.theoj.org/papers/10.21105/joss.02154.pdf)); UMX 5.3–6.3 ([openunmix](https://pypi.org/project/openunmix/)) | MIT; UMX-L weights NC | TF / [free-music-demixer](https://github.com/olilarkin/free-music-demixer) (WASM) | Fast, legacy quality |

What this means for us:

- Every vocal separator that clearly beats HTDemucs is either **non-commercial** or PyTorch-only. Keep htdemucs_6s.
- **Use more of its output.** The model already computes all six sources in every window (`separate.js` `stemOf` picks one), so the accompaniment stem costs nothing extra. Bass + other + guitar + piano = the mix minus drums and vocals.
- Chords from de-vocalled stems help learned recognizers a little:
  - Remixing HTDemucs stems before BTC gave a small, significant WCSR gain, and **boosting vocals hurt** ([Mitoma & Furuya, APSIPA 2025](https://apsipa.org/proceedings/2025/papers/APSIPA2025_P307.pdf)).
  - An LLM-orchestrated pipeline gained 0.8–1.2 points by choosing drum- and vocal-removed inputs, with the **bass stem used for the root** ([arXiv 2509.18700](https://arxiv.org/html/2509.18700v1)).
  - For our chroma-template recognizer the gain should be larger, because the sung melody is what tilts the chroma toward the wrong triad *(inference)*.
- **AVX.** Official onnxruntime CPU builds dispatch kernels at runtime and run on CPUs without AVX ([MLAS cmake](https://github.com/microsoft/onnxruntime/blob/main/cmake/onnxruntime_mlas.cmake); test on a no-AVX Celeron in [Handy#2131](https://github.com/cjpais/Handy/pull/2131)). TensorFlow binaries need AVX ([Intel](https://intel.com/content/www/us/en/support/articles/000058875/software/development-software.html)), which is why the worker runs tfjs on wasm.

### 1.2 Vocal melody (f0 → notes)

| Model | Accuracy | Size | License | ONNX |
|---|---|---|---|---|
| **RMVPE** ([Interspeech 2023](https://arxiv.org/abs/2306.15412)) | **Polyphonic mix:** MIR-1K RPA 95.4 / RCA 95.8. **Clean vocals:** RPA 97.3 | ≈90M params (card, unverified) | MIT (RVC) / Apache code | **[Scicom-intl/rmvpe-onnx](https://huggingface.co/Scicom-intl/rmvpe-onnx)**: 16 kHz waveform in, mel inside the graph, 10 ms salience out; RTF 0.017–0.054 on CPU |
| **FCPE** ([2025](https://arxiv.org/abs/2509.15140)) | MIR-1K RPA 96.8 | 10.8M, 48 MB | MIT | [Scicom-intl/fcpe-onnx](https://huggingface.co/Scicom-intl/fcpe-onnx); RTF 0.007–0.022 |
| CREPE | MIR-1K RPA 97.8 (clean) | 22M | MIT | onnxcrepe; ≈42× slower than SwiftF0 |
| PESTO ([ISMIR 2023](https://arxiv.org/abs/2309.02265)) | RPA 96.1 | 29k | **LGPL-3** | Export script |
| SwiftF0 ([2025](https://arxiv.org/abs/2508.18440)) | Ties RMVPE on pitch F1 (repo claim) | 14–96k | MIT | ONNX; runs in ORT-web |
| **Basic Pitch** (ours) | **RPA 23.8** when used as a monophonic f0 tracker ([SwiftF0 benchmark](https://arxiv.org/html/2508.18440v1)) | 17k | Apache | `nmp.onnx` |

Notes directly from singing (MIR-ST500, COnPOff):

- Mel-RoFormer transcription 0.625; no released weights found ([Wang et al.](https://arxiv.org/html/2409.04702v1)).
- ROSVOT (ACL 2024) takes RMVPE f0 + mel and reaches COnPOff 77% on its own test set ([paper](https://arxiv.org/html/2405.09940v2)). Weights license unstated; CUDA examples only.
- SOME and its successor GAME (openvpi; MIT code; ONNX export) are the next candidates for direct note output ([SOME](https://github.com/openvpi/SOME), [GAME](https://github.com/openvpi/GAME)).
- **Sheet Sage** produces melody + harmony lead sheets ([Donahue et al., ISMIR 2022](https://arxiv.org/abs/2212.01884)). Ruled out: weights CC BY-NC-SA and Jukebox needs a GPU.

From f0 to notes:

- Tony / pYIN decodes notes with an HMM over the f0 track ([Mauch et al. 2015](https://code.soundsoftware.ac.uk/projects/tony)).
- SwiftF0's `segment_notes` uses a pitch-hold rule plus splits at loudness dips.
- ROSVOT shows that word boundaries help.

**Takeaway:** Basic Pitch is a polyphonic note model. On a vocal stem it is the wrong tool, which explains the chopped 16ths and spurious rests. An f0 tracker plus HMM/median note segmentation snapped to the beat grid is the established fix.

### 1.3 Chord recognition

| System | WCSR (majmin / root) | License | ONNX |
|---|---|---|---|
| BTC ([ISMIR 2019](https://ar5iv.labs.arxiv.org/html/1907.02698)) | 82.3 / 83.5 (170-class) | Code MIT; **weights CC BY-NC-SA** | — |
| CNN+CRF (madmom) | majmin 83.1 | **Models CC BY-NC-SA** ([madmom](https://github.com/CPJKU/madmom)) | — |
| ChordFormer ([2025](https://arxiv.org/html/2502.11840v1)) | majmin 84.1, root 84.7 | No weights released | — |
| **ChordMini ChordNet 2E1D** ([2026](https://arxiv.org/abs/2602.19778)) | Close to its BTC teacher (exact numbers unverified) | MIT weights per [card](https://huggingface.co/musetric/chordmini-onnx); verify upstream | **`chordnet.onnx` 17 MB**; input is a librosa log-CQT (22,050 Hz, hop 2048, 144 bins) that would need a JS port |
| Chordino / NNLS | — | **GPL** | Vamp |
| Essentia | — | Models CC BY-NC-ND | essentia.js |

Relative minor vs major (G#m for E) is decided by E vs D#. Three remedies:

- Take chroma from the accompaniment, not the mix.
- Add a **bass-stem root prior** ([arXiv 2509.18700](https://arxiv.org/html/2509.18700v1)).
- Decode with key-aware transitions.

### 1.4 Beats

Beat This! small (MIT; GTZAN F1 88.8 vs 89.1 for the large model; no DBN needed) is already the best practical choice ([ISMIR 2024](https://arxiv.org/html/2407.21658v1)). The bench confirms it: beat F ≈ 0.99 on synthetic songs.

### 1.5 Arranging and harmonization

**Rule-based / optimization**

- Harmonization as constraint satisfaction ([Pachet & Roy 2001](https://www.francoispachet.fr/wp-content/uploads/2021/01/pachet-01-Musical_Harmonization_with_Constraints.pdf)).
- HMM/Viterbi harmonizer ([Allan & Williams, NIPS 2004](https://proceedings.neurips.cc/paper/2004/hash/b628386c9b92481fab68fbf284bd6a64-Abstract.html)).
- Voice-leading geometry: L1 "size" of motion ([Tymoczko, *Science* 2006](https://www.nature.com/articles/442149a)).
- A working DP harmonizer with explicit weights is [ekzhang/harmony](https://github.com/ekzhang/harmony) (BSD-3):
  - crossing +40
  - parallel 5ths +60
  - parallel 8ves +100
  - unresolved 7th or leading tone +100
  - quadratic leaps
  - upper voices within an octave
- JS: [tonal.js](https://github.com/tonaljs/tonal) (MIT) for chord spelling. Its `voice-leading` package is trivial.

**Learned SATB**

- [Coconet](https://magenta.tensorflow.org/coconet): Magenta.js, Apache-2.0, ≈400 KB int8, `infill()` with a mask, so the melody in voice 0 can be fixed.
  - Bach Doodle: ≈2 s per 2 bars on WebGL; more parallels on out-of-range melodies ([Bach Doodle, ISMIR 2019](https://ar5iv.arxiv.org/html/1907.06637)).
- DeepBach ([ICML 2017](https://arxiv.org/abs/1612.01010)), BachBot ([ISMIR 2017](https://archives.ismir.net/ismir2017/paper/000156.pdf)).
- DeepChoir, chord-conditioned SATB ([ICASSP 2023](https://arxiv.org/abs/2202.08423v4)).
- AI Harmonizer, an AMT fine-tuned on chorales ([NIME 2025](https://arxiv.org/abs/2506.18143)).
- **All are trained on 300–400 Bach chorales; none is evaluated on pop.**

**Pop accompaniment / symbolic generation**

- AccoMontage 1–3 ([2021](https://arxiv.org/abs/2108.11213), [2022](https://arxiv.org/abs/2209.00353), [2023](https://arxiv.org/abs/2310.16334v1)).
- POP909 ([2020](https://arxiv.org/abs/2008.07142v1)).
- Polyffusion ([2023](https://arxiv.org/pdf/2307.10304)).
- Whole-song hierarchical diffusion ([ICLR 2024](https://arxiv.org/abs/2405.09901v1)).
- Anticipatory Music Transformer (Apache-2.0; 128M/360M; Lakh-trained infilling) ([TMLR 2024](https://arxiv.org/abs/2306.08620)).
- MuseCoco, text2midi, NotaGen, MuPT ([MuPT, ICLR 2025](https://arxiv.org/abs/2404.06393) documents bars drifting out of alignment across tracks).
- These are piano- or GM-oriented, mostly Python/GPU, and none targets voices.

**Automatic a cappella**

- The only directly comparable system found is **Lam, Lo & Chau, "Automated Pop-to-A Cappella Score Generation", AIMC 2025** ([Zenodo](https://zenodo.org/records/16955742), CC BY 4.0):
  - audio → PiCoGen2 piano cover → melody heuristic → four Bi-LSTMs (one per S/A/T/B) trained on 20 songs;
  - ranges S 60–79, A 55–74, T 48–67, B 40–60;
  - a **rule-based vocal-percussion module**: strength class → 4-bar density blocks → a 16-step kick/snare pattern bank → hi-hats ∝ density → B/K/T syllables.
  - The vocal-percussion module is portable. The LSTMs need data we don't have.

**LLMs writing music**

- GPT-4 produced valid ABC in 94.6% of prompts, but most structured prompts gave malformed output ([ChatMusician 2024](https://arxiv.org/html/2402.16153v1)).
- ComposerX (multi-agent GPT-4, <$0.80 a piece) needed format instructions ([ISMIR 2024](https://arxiv.org/html/2404.18081v1)).
- ABC-Eval found sequence-level reasoning weak ([2025](https://arxiv.org/abs/2509.23350)).
- Claude was best across symbolic formats on theory tasks, 75% with MEI ([SciTePress 2025](https://www.scitepress.org/Papers/2025/135061/135061.pdf)).
- Libretto (2026) makes LLM agents write on an **explicit onset-slot, per-voice, bar-level grammar** with self-revision ([arXiv 2606.22708](https://arxiv.org/abs/2606.22708)).
- **Lesson:** impose the structure in code. Let the LLM choose, not count bars.

### 1.6 What a cappella arrangers actually do

Sources: Sharon & Bell, *A Cappella Arranging* (Hal Leonard 2012; [TOC](https://libcat.library.tamu.edu/Record/in00002866270/TOC)); Sharon, "Contemporary A Cappella Arranging in Ten Steps" ([SBO 2017](https://sboplus.net/contemporary-a-cappella-arranging-in-ten-steps/)); BHS ([8 ways](https://www.barbershop.org/8-ways-to-start-arranging-barbershop)); workshop notes ([Wardrobe](https://midnightmusic.com/wp-content/uploads/2011/03/Contemporary-A-Cappella-Arranging-Workshop-notes.pdf)); [Rucker 2011](https://phoenixfiles.olin.edu/do/1073/iiif/1f3e1a3e-0a1a-41f2-8f19-eb4c1edd580d/full/full/0/default.pdf) citing Duchan 2007; [Acapella Club 2025](https://acapella.club/blog/arranging-pop-songs-for-choir).

- **Process.** Choose a form and cut long intros and solos. Write the solo, **then the bass line**, then the "uppers" (Sharon's steps 4, 6, 7, 8).
- **Bass**
  - The "second melody". Copy the original bass line if it is memorable; otherwise roots and fifths, with the bass guitar's rhythm.
  - Syllables "dm/doom/bm".
  - No whole notes except in ballads.
  - Avoid a "divorced bass" (more than an octave below the next voice) and octaves doubling the melody.
- **Uppers**
  - Rhythms different from the solo and the bass.
  - Imitate the instruments: strings/pads "oo/mm"; brass "bah/dah"; guitar strums "jen/jin" (Duchan p. 486).
  - "Engine-room" altos and tenors sing ostinatos locked to the bass.
  - Smooth voice leading.
  - Duet/trio writing on the words in places.
  - **Block-chord homophony is a contrast device, not the default** (Rucker).
- **Dynamics by vowel:** oo < oh < ah; doo < do < da.
- **Voicing**
  - Avoid close voicing low in the range (mud) and big gaps in the middle.
  - Add 9ths and suspensions.
  - Keep backgrounds out of the lead's way.
- **Form**
  - Verse 1 light (bass + hum), pre-chorus building, chorus full and rhythmic, bridge thinned or polyphonic, final chorus with a descant.
- **Vocal percussion:** kick "B", snare "K/psh", hat "t/ts".

### 1.7 Symbolic shortcuts (use an existing lead sheet or MIDI)

- **Hooktheory:** the API exposes only "Trends"; TheoryTab data is not available. The Sheet Sage data derived from it is CC BY-NC-SA ([API](https://hooktheory.com/api/trends/docs)).
- **Lakh MIDI:** 176k files, 45k matched to MSD, CC-BY 4.0 for the dataset; the songs stay copyrighted and coverage of current pop is patchy ([LMD](https://colinraffel.com/projects/lmd/)).
- **Chordonomicon:** 666k progressions, effectively non-commercial ([arXiv](https://arxiv.org/abs/2410.22046), [card](https://huggingface.co/datasets/ailsntua/Chordonomicon/raw/main/README.md)).
- **McGill Billboard:** CC0 per mirdata; good as a **chord-transition prior**.
- **Services:** Spotify audio analysis is closed to new apps since 2024-11-27 ([blog](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api)). Chordify has no API.
- **Alignment:** a found MIDI can be aligned to the recording with synthesized-CQT DTW ([Raffel & Ellis, ICASSP 2016](https://daphneo.github.io/DECIBEL/html/codedescription/audiomidialigner.html)).

**Conclusion:** no legal, free per-song lead-sheet API exists. The practical shortcut is **user-supplied MIDI/MusicXML/MuseScore** (the app already imports these; see `feat/mscz-import`), aligned by DTW. That is a product feature, not a research branch. The bench's `oracle` adapter measures its ceiling: what the current back end does with a perfect symbolic input.

---

## 2. Three strategies to prototype

The front end and the back end fail independently. The baseline below shows this directly:

- **Front end.** The raw melody reaches raw-pitch accuracy 0.66 and note F1 (±150 ms) 0.44 on the synthetic songs; on the distorted-guitar song that drops to 0.50 and 0.28. The beat chords are near-perfect on the clean synthetic band (root 0.96), yet the chord symbols the arranger writes score only 0.78.
- **Back end.** With a **perfect** front end (oracle), `solo_ttbb` still writes 66 parallel fifths/octaves per 100 vertical transitions (49 with the real front end). Its backing sings ≈1.4 notes a bar.

So one strategy fixes the front end with the back end unchanged (A), and two replace the back end with the front end unchanged (B rule-based, C model-driven). The judge can then compare A against baseline, and B against C on equal footing. The winners combine.

### Strategy A — Separation-first front end

**Idea.** Stop asking Basic Pitch to hear a singer or a full mix:

- an f0 tracker (RMVPE) plus note segmentation for the tune;
- chords from the de-vocalled, de-drummed accompaniment stem with a bass-stem root prior;
- **existing `arrangeSong` untouched**, so the gain is attributable.

**Architecture**

```
mix ──htdemucs_6s (one pass, all 6 stems)──► vocals ──16 kHz──► RMVPE (ONNX) ──► f0 + voicing (10 ms)
                                        │                                         └► notes: median filter → split on voicing gaps,
                                        │                                            > 0.6 st jumps held ≥ 80 ms, loudness dips
                                        │                                            → note pitch = median → drop < 1/16 → Basic-Pitch-shaped notes
                                        ├─► accomp = bass+other+guitar+piano ──► Basic Pitch frames ──► beatChroma ──► chords
                                        └─► bass stem ──► lowest strong pitch per beat ──► root prior (bonus in chordEmission)
mix ──Beat This!──► beats (unchanged)
notes + chords + beats ──► arrangeSong (unchanged)
```

**Models**

- htdemucs_6s: already used.
- **RMVPE ONNX** `Scicom-intl/rmvpe-onnx/rmvpe.onnx` (MIT; 186 MB fp16-stored; waveform in) on `onnxruntime-node`, or the app's `onnxruntime-web` on Intel Macs.
- Fallback: `fcpe.onnx` (48 MB, MIT).
- Optional later: ChordMini `chordnet.onnx` (needs a CQT port).

**Expected wins**

- Melody RPA/RCA and note F1 up sharply (RMVPE is ≈97% RPA on clean vocals vs Basic Pitch's ≈24% as an f0 tracker). Baseline to beat: front-end RPA 0.66, voicing recall 0.73, note F1 0.44 (±150 ms); written-tune note F1 0.60; rock song 0.33.
- Fewer short notes and rests per bar (lead rests/bar 0.38; 0.6–0.7 on the rock song and the real recordings).
- Chord root/majmin up on band songs, and relative-minor confusion down, because the tune no longer biases the chroma. The synthetic accompaniment is too clean to show this: raw chords already score 0.96–0.99 there. Judge it on hand-annotated real recordings (`bench/truth/<id>.json`, see §3) and on the harsh-interval and `backingInChord` scores of the real songs.

**Risks**

- RMVPE's 1.1 GB RSS and ≈10–40 s per song on a no-AVX CPU *(est.)*.
- Separation failures propagate. The synthetic voice already shows windows where htdemucs drops the singer.
- Mapping f0 to notes needs tuning: vibrato, scoops.
- Model download size.

**Effort:** 2–3 days for a prototype (1 day melody, 1 day chords, 0.5 day bench tuning).

**Implementation brief**

1. In `separate.js` add `separateSources([l, r], { sources: ['vocals', 'bass', 'other', 'guitar', 'piano'] })`. Call `stemOf` once per source on the **same** model output (one inference per window), overlap-add each, and return `{ vocals, bass, other, guitar, piano }`. Make `separateSource` a wrapper.
2. In `worker/arranger/models.js` download `rmvpe.onnx` to `CACHE_DIR` (pin the HF revision), as `separatorBytes` does. Add `models.rmvpe`.
3. New `app/src/tabs/vocal/arrange/pitch.js`:
   - `trackPitch(vocals16k, { runtime, model })` → `{ hz: Float32Array, confidence: Float32Array, hop: 0.01 }`. Feed 16 kHz mono in chunks of ≈30 s with 1 s overlap, then take an argmax with local weighted average over the 360 cents bins (20 cents per bin from C1, the RMVPE decoding).
   - `segmentNotes({ hz, confidence }, { threshold: 0.35, minDur: 0.08 })` → `[{ startTimeSeconds, durationSeconds, pitchMidi, amplitude }]`:
     - median-filter the MIDI contour (7 frames);
     - open a note when voiced;
     - close it on unvoiced ≥ 40 ms, or when the median-filtered pitch departs > 0.6 st from the running note median for ≥ 80 ms;
     - pitch = round(median);
     - drop notes < 80 ms.
4. In `pipeline.js`:
   - replace `transcribeAudio(vocals …)` + `dropBleed` with `segmentNotes(trackPitch(resample16k(vocals)))`;
   - compute `frames` from `evaluateAudio(accomp)` (accomp = sum of bass/other/guitar/piano stems, mono 22.05 kHz) instead of `song`;
   - keep `song` for beats.
5. Bass root prior:
   - per beat, take the strongest Basic Pitch frame activation below MIDI 52 on the bass stem (or RMVPE on the bass stem) → pitch class;
   - pass it as `profile.bass` (`beatChroma` already carries a `bass` field) so `chordScores`' BASS_BONUS applies;
   - raise BASS_BONUS to ≈0.12 and test on the bench.
6. Fallback: if the accompaniment stem is near silent (a cappella input), use `song`, as today's comment in `pipeline.js` intends.
7. Bench: `npm run bench -- --adapter baseline`. The adapter calls `arrangeAudio`, so no adapter change is needed unless stages are renamed. Compare `frontEnd.melody` and `frontEnd.chords` with the baseline JSON. Iterate thresholds with `--reuse-analysis` off.

### Strategy B — A cappella texture engine (rule-based back end)

**Idea.** Write the backing the way Sharon's ten steps say: **bass line first**, then upper voices with their own rhythm and syllables, chosen per section, voiced by a DP with real voice-leading costs. Plus optional vocal percussion. Same analysis in, MusicXML out.

**Architecture** (all pure JS, in `arrange/`)

```
analysis (notes, chords, bars, words) ──► leadLine/placeLine (as now) ──► tune
chords ──► sections (repetition of 4/8-bar chord+tune windows → A/B labels; energy from melody density/range)
       ──► texture plan per section: { bass: 'roots-half' | 'roots-8ths' | 'walk', uppers: 'pad-oo' | 'ostinato-doo' | 'strum-jen' | 'homophony', vp: on/off }
bass   ──► Viterbi over (slot, pitch): roots on downbeats, fifths/octaves on weak slots, approach notes, range 38–60, no divorce
uppers ──► rhythm cells from a pattern library (onset, dur, syllable) keyed by meter × tempo band × texture
       ──► Viterbi over voicings per cell onset (extend voiceSegments): ekzhang-scale costs + below-lead + no lead doubling
vp     ──► AIMC-2025 pattern bank (B / K / t) as an extra percussion part (unpitched, lyrics B/K/t)
```

**Concrete rules (starting weights; *proposal*, tune on the bench)**

- **Bass** (MIDI 38–60):

| Term | Cost |
|---|---|
| non-root on a bar downbeat | +8 |
| non-root on a half-bar chord change | +5 |
| inversion with stepwise bass | +2 instead |
| 5th or octave on weak slots | 0 |
| other chord tone on weak slots | +2 |
| non-chord tone on weak slots | +6 |
| step into the next chord's root on the last weak slot | −2 |
| leap > P5 | +3 |
| leap > octave | +10 |
| same pitch class as the tune on a strong beat (octaves with the lead) | +6 |
| more than an octave below the next voice | +8 |

- **Uppers:**

| Term | Cost |
|---|---|
| crossing / overlap | +40 |
| parallel 5ths | +60 |
| parallel 8ves | +100 (ekzhang scale) |
| adjacent uppers > octave apart | +15 |
| interval < m3 below MIDI 52 (mud) | +10 |
| background at or above the lead (unless descant) | +20 |
| unison with the lead | +8 |
| missing 3rd | +25 |
| missing 7th of a 7th chord | +6 |
| common tone held | −2 |
| 9th on a sustained pad | −1 |

- **Pattern library** (meter 4/4, 3/4, 6/8 × tempo band):

| Tempo | Bass | Uppers |
|---|---|---|
| < 80 BPM | half notes "doom" | pads "oo → oh → ah", restated at chord changes |
| 80–110 BPM | quarters/eighths "dm/bm" | eighth ostinato "doo/dn" with offbeat "jen" in the middle parts |
| > 110 BPM | eighths with rests | "jen/jin" strums, "bah/dat" stabs, echo of lyric fragments |

- **Form:**
  - verse 1 = bass + pad;
  - repeat / chorus = ostinato + VP;
  - homophony (today's block harmony) only for the final chorus or a tag, as contrast.

**Expected wins**

- Parallels per 100 from 49 (`solo_ttbb`; 66 on oracle input) toward < 5, where TTBB/SATB already are (1–2).
- Crossing and spacing stay ≈0.
- Backing notes per bar rise from 1.6 (`solo_ttbb`) or 3.6 (TTBB/SATB, which shadow the tune) to 4–8 notes in rhythms of their own, so it reads as a cappella, not a hymn.
- `backingInChord` stays high.
- Melody and chord accuracy unchanged (same front end).

**Risks**

- Patterns may clash with the tune's syncopation. Mitigate with a harsh-interval cost against the tune.
- Too many knobs.
- Lyrics placement for backing parts on words.
- MusicXML for an unpitched VP part (use a percussion clef staff, or a normal staff on one pitch with B/K/t lyrics).

**Effort:** 3–4 days (bass DP 1 day; pattern library + uppers DP 1.5 days; sections/VP 1 day).

**Implementation brief**

1. New `app/src/tabs/vocal/arrange/texture.js`:
   - `sections(chordsPerBar, tunePerBar)`: hash each 4-bar window by (chord ids, quantized tune contour); repeated windows share a label. Energy = notes per bar + tune register.
   - `plan(sections, bpm, meter)` → per-bar `{ bassStyle, upperStyle, vp }`, using the table above.
2. New `bassLine.js`:
   - `bassLine(chordAt, measures, beatsPerBar, plan, tune)` → events `{ start, end, midi, lyric }`.
   - States per rhythm slot of the chosen pattern = pitches 38–60. Viterbi with the bass costs above.
   - Lyric syllable from the pattern.
3. New `patterns.js`: rhythm cells per style as `[[onsetSixteenth, durSixteenths, syllable], …]` per bar, one array per upper part (top first), so the parts can interlock: tenor offbeats, baritone downbeats.
4. In `arrange.js`, a new path for `solo_ttbb` (and optionally `satb`/`ttbb` when the tune is in the top part):
   - the bass part comes from `bassLine`;
   - the upper backing parts take their segments from the pattern onsets instead of `harmonySegments`;
   - `voiceSegments` gets the new cost terms, with the bass fixed as a given part (it already supports a fixed tune part; generalize to a set of fixed parts).
   - Remove `blockChord` from the default path.
5. Optional `vp` part: an extra `<score-part>` "Vocal Perc." with percussion clef. Patterns from AIMC 2025: strength class from tempo + onset density; 16-step kick/snare bank; hats ∝ density.
6. Fix `harmonyXml` placement while there: in `partXml`, write `<offset>` (or split the carrying rest/note) so chord symbols land on their beat.
7. Bench: `npm run bench -- --reuse-analysis` (front-end output reused: seconds per run), plus `--adapter oracle` (`oracle.js` calls `arrangeSong`, so it picks up the change automatically) to see the back end on perfect input. Targets: parallels/100 < 10, crossing ≈ 0, notes/bar (backing) 3–8, backingInChord ≥ 0.8, harsh ≤ baseline.

### Strategy C — LLM-planned arrangement with a deterministic realizer (model-driven back end)

**Idea.** Use the musical knowledge a frontier LLM has about a cappella idioms (texture choice, syllables, bass lines, call-and-response, where to thin out). Never let it write raw notes or count bars, the documented failure modes (ChatMusician, MuPT, ABC-Eval). The LLM sees a compact, bar-indexed summary of the song and returns a **schema-validated JSON plan with chord-relative pattern cells**. Code realizes pitches with a voice-leading DP and repairs anything invalid. This is Libretto's lesson (structure imposed outside the LLM) and MuseCoco's attribute bottleneck, applied to voices.

**Architecture**

```
analysis ──► leadLine/placeLine (as now) ──► song summary (JSON):
   key, bpm, meter, bars: [{ bar, chord(s), tune: "E4 q, D4 e, …" (scale degrees + rhythm), lyric words }],
   sections (from repetition), voicing + ranges
        ──► Claude (Messages API, tool/JSON-schema output, temperature 0.3)
            returns { sections: [{ bars:[a,b], texture, parts: { Bass: cell, T1: cell, … } }] }
            cell = { pattern: [[onset16, dur16, degree ('R'|'3'|'5'|'7'|'9'|'approach'|'tune+3'…), syllable]], repeat: 'bar'|'2bars' }
        ──► validator (bars covered, onsets inside the bar, known degrees, ranges) → repair or rule-based default per section
        ──► realizer: degrees → pitches per part by DP (nearest-motion + range + no parallels + below lead)
        ──► partXml / scoreXml (as now)
```

**Models / libraries**

- Claude via `@anthropic-ai/sdk` with a JSON schema (tool use) for the plan. One call per song, ≈2–6k tokens out *(est.)*; per-song cost on the order of cents (check current pricing in the API docs before rollout).
- No local model, so nothing new runs on the no-AVX VM.
- **Offline alternative if no API access:** Magenta.js **Coconet** `infill` (Apache-2.0, ≈400 KB) on the tfjs wasm backend the worker already loads, filling A/T/B under the tune in 2-bar windows, then re-scored with B's voice-leading costs. Expect chorale idiom.

**Expected wins**

- The most varied and idiomatic textures and syllables: section contrast, hooks echoed, bass riffs that follow the song's feel.
- Voice-leading metrics as good as B's, since the realizer enforces them.

**Risks**

- Nondeterminism. Pin the temperature and model id, and cache plans by song hash.
- Latency of 10–60 s.
- An API key on the worker (secrets; spend caps).
- Plans that ignore the tune's rhythm. Feed the tune grid; harsh-interval check in the realizer.
- The bench must be run with a key; the judge should average 2–3 runs.

**Effort:** 3 days (summary + schema + prompt 1 day; realizer + validator 1.5 days; bench runs 0.5 day).

**Implementation brief**

1. `app/src/tabs/vocal/arrange/summary.js`: from `arrangeSong`'s intermediates (tune events on the grid, `chordAt`, measures, sections), build the bar-indexed summary. Tune notes as scale degrees with durations in sixteenths, e.g. `"3:4 2:2 1:2"`.
2. `worker/arranger/plan.js` (server only; no key in the browser):
   - `planArrangement(summary, { voicing })` → validated plan.
   - Prompt: Sharon's rules (bass first and memorable; uppers rhythmically distinct; pads vs ostinato vs strums; vowel = dynamics; homophony as contrast; VP optional) plus the JSON schema plus 2 few-shot examples (hand-written for `ode_to_joy` and `four_chord_rock` from the bench).
   - Validate with a small hand-written checker. On failure, one repair round with the validator's error list, then a rule-based default for that section.
3. `realize.js`:
   - for each part and pattern onset, the candidate pitches are those whose pitch class matches the degree of the chord at that onset (`approach` = a step into the next chord's degree), inside the part's range;
   - Viterbi per part, top to bottom, with B's motion, parallel and crossing costs against the parts already placed and the tune.
4. Wire it in as a new voicing family (`solo_ttbb_llm`) or an `arrangeSong` option `{ planner }`, so the bench can run both.
5. Bench: a new adapter `bench/adapters/llm.js` that calls the baseline front end (reuse `adapters/baseline.js` logic) and the new back end, with `ANTHROPIC_API_KEY` set. Run `--reuse-analysis` for back-end-only comparisons, and record plan JSON next to each MusicXML for the judge.

### How the judge should compare

- **A vs baseline:** `frontEnd.melody.*`, `frontEnd.chords.*`, and the per-voicing written-melody and sung-harmony accuracy; runtime RTF.
- **B vs C** (same front end, `--reuse-analysis`, and on `--adapter oracle`-style perfect input):
  - `parallelsPer100`, `crossingFrac`, `spacingFrac`, `harshFrac`, `meanLeapBacking`, `notesPerBarBacking`, `backingInChord`, `validBars`;
  - **a listening test** on the MusicXML: render each `*.musicxml` in MuseScore. Objective metrics cannot judge idiom.
- **The winners combine:** A + (B or C).

---

## 3. The benchmark (`worker/arranger/bench/`)

### What's in it

| File | Role |
|---|---|
| `songs.js` | The test set: 6 synthetic songs with truth, 3 real CC/PD recordings |
| `build-set.js` | Renders the synthetic songs and downloads the real ones into `bench/data/` (git-ignored; deterministic) |
| `lib/synth.js` | Klatt-style formant **singing-voice synthesizer** for the melody |
| `lib/musicxml.js` | MusicXML reader (parts, ties, chords, backup, harmony, bar integrity) |
| `lib/metrics.js` | All metrics (mir_eval-style, reimplemented in JS) |
| `lib/chords.js`, `lib/wav.js` | Chord vocabulary/reductions; WAV I/O via ffmpeg |
| `adapters/baseline.js` | The current arranger (models + `arrangeAudio` + `arrangeSong`); defines the adapter contract |
| `adapters/oracle.js` | The current back end fed the truth (ceiling for a perfect front end) |
| `run.js` | Runs an adapter on the set → `results.json`, `summary.md`, `<song>.<voicing>.musicxml` |
| `selftest.js` | Sanity checks of the metrics |
| `results/` | Committed baseline and oracle results and MusicXML |

**Synthetic songs.** Melody plus chords from scores in this repo. Each melody is sung by a formant synthesizer: glottal pulses, jitter, breath, open vowels, consonants placed before the beat, scoops, vibrato. The accompaniment is played by FluidSynth from the chords with the SONiVOX GM soundfont (Apache-2.0, shipped by alphaTab). Every song has known melody notes, chords, beats, downbeats and key, plus `vocal.wav`/`accomp.wav` stems for oracle-separation experiments.

| id | source | meter / tempo | style | why |
|---|---|---|---|---|
| amazing_grace | `app/public/midi-files/amazing-grace.musicxml` + hand chords | 3/4, 80 | folk guitar arpeggio + bass | 3/4, pickup, slow |
| ode_to_joy | `app/public/midi-files/ode-to-joy.musicxml` + hand chords | 4/4, 112 | piano block chords + bass + drums | Simple diatonic |
| twinkle | `supabase/seed/notation/twinkle-twinkle.musicxml` → D major | 4/4, 100 | e-piano syncopation, synth bass, drums | Half-bar changes, not in C |
| four_chord_rock | `four-chord-strum.musicxml` harmony (Em C G D), generated melody | 4/4, 104 | **distorted guitar** + bass + drums, voice −3 dB | vi–IV–I–V: relative-minor trap, rock chroma |
| rising_sun | `house-of-the-rising-sun.musicxml` harmony (Am C D F …), generated melody | 6/8, 84 | arpeggio | Compound meter, minor |
| because | `app/public/midi-files/because.mid` (top voice = melody; other voices → strings + bass; chords derived per half-bar) | 4/4, ≈90 | strings | Real song harmony (C#m, dim chords) |

**Real recordings** (no truth, so score metrics and runtime only; never YouTube):

| id | source | license |
|---|---|---|
| love_in_vain | [Colin Ross Band, 2004](https://commons.wikimedia.org/wiki/File:Love_In_Vain_Blues_-_Colin_Ross_Band,_2004.ogg) | CC BY-SA 3.0 |
| welcome_to_the_war | [Chew & Tarkelly](https://commons.wikimedia.org/wiki/File:Welcome_to_the_War_(It%27s_Over).ogg) | CC BY-SA 3.0 |
| parini_na | [Clark Aranilla (sample)](https://commons.wikimedia.org/wiki/File:Parini_Na!_by_Clark_Aranilla.ogg) | CC BY-SA 4.0 |

SHA-256s are in `data/real/<id>/source.json` after a build.

**Hand annotations (recommended before judging Strategy A's chords).** Drop a `bench/truth/<id>.json` with any of these keys and the runner scores that song too:

- `chords`: `[{ start, end, root (0–11 or null), kind ('maj'|'min'|'7'|…) }]`, in seconds of the file;
- `melody`: `[{ start, end, midi }]`;
- `beats`: `[s]`;
- `key`: `{ tonic, minor }`.

Annotated real songs appear in the per-song tables. The means stay over the synthetic songs, so runs remain comparable. Annotating the chords of the three real recordings (about 30 min each with Sonic Visualiser) is the single most useful addition: the synthetic band is too clean to reproduce the full-mix chord errors (raw chord root 0.96–0.99 there).

**Caveat on the synthetic voice.** htdemucs is sensitive to how "vocal" the synthetic singer sounds:

- With close vowels and a clean source, it dropped whole stretches of the voice from its vocal stem: 0–20% kept in some 5 s windows.
- With the shipped settings (breathy, jitter, open vowels, wide vibrato) it keeps 66–99%, mostly over 90%.

Front-end numbers on synthetic songs are therefore a **proxy**. They are good for comparing strategies, not for absolute claims. The `vocal.wav`/`accomp.wav` stems allow an "oracle separation" check.

### Metrics

**Truth-based** (synthetic songs; mir_eval definitions, reimplemented in JS):

- **Melody** (10 ms frames):
  - voicing recall and false alarm;
  - raw pitch (RPA, ±50 cents) and raw chroma (RCA) accuracy;
  - overall accuracy;
  - note F1: onset ±50 ms (COnP), ±150 ms (one 16th at ~100 BPM, fair to grid-quantized output), octave-blind ±150 ms, and with offsets (COnPOff).
  - Scored twice: the front end's raw line (`frontEnd`), and **the tune as written in the arrangement**, mapped back to recording time and key through the adapter's `toSeconds` and `transpose`.
- **Chords:**
  - WCSR at root and majmin (non-maj/min reference chords are excluded from majmin, as in mir_eval);
  - relative-minor confusion rate;
  - segmentation (1 − max(over, under) directional Hamming);
  - changes per minute.
  - Three versions:
    - the raw beat chords (`frontEnd`);
    - the **chord symbols written** in the MusicXML (`chords`);
    - the **harmony actually sung**: a template match per beat of all parts' pitch classes (tune at half weight, lowest backing note as bass) (`harmonySung`).
- **Key:** MIREX weighted score (1 / 0.5 fifth / 0.3 relative / 0.2 parallel).
- **Beats:** F-measure ±70 ms, and the best over double/half tempo.

**Score-based** (every song, from the MusicXML):

- **Range**
  - `rangeOutBacking` / `rangeOutLead`: fraction of notes outside a fixed choral range table by part name: S 60–79, A 55–74, T1 50–69, T2 47–65, T 48–69, Bari 43–64, B 38–60, Solo/Lead 45–79.
  - `rangeExcessPerNote`: semitones beyond the range, per backing note.
- `parallelsPer100`: parallel 5ths/8ves/unisons between any two parts per 100 vertical-slice transitions. Both parts move in the same direction and keep interval class 0 or 7. Can exceed 100.
- `crossingFrac`, `spacingFrac`: share of time with neighbouring backing parts crossed, or more than an octave apart (more than a 12th for the lowest pair). The lead is exempt.
- `harshFrac`: share of time with a m2/M7 (or compound) between any two sounding parts.
- `meanLeapBacking`, `bigLeapFracBacking`: mean interval between consecutive backing notes, and the share of leaps larger than a fifth.
- **Rhythm**
  - `shortNoteFracLead` / `shortNoteFracBacking`: notes shorter than an eighth;
  - `restsPerBarLead`: rest runs per bar inside the tune;
  - `shortRestsPerBarLead`: the same, counting only rests shorter than a beat;
  - `notesPerBarBacking`: texture activity.
- `backingInChord`: share of backing-note time on tones of the written chord symbol.
- `validBars`: all parts have the same bar count, and every bar adds up to its time signature.
- **Runtime:** wall time per song, RTF, per-stage milliseconds, model setup.

### How to run

```bash
cd worker/arranger
npm --prefix ../../app ci --omit=dev --ignore-scripts      # once (the app's models and @tonejs/midi)
npm --prefix ../../app install --no-save @tensorflow/tfjs-backend-wasm@3.21.0
npm install                                                  # the worker's own deps
brew install fluid-synth ffmpeg                              # or apt; FLUIDSYNTH / FFMPEG env to override
npm run bench:build                                          # renders data/synth/*, downloads data/real/* (≈30 s)
node bench/selftest.js                                       # metric sanity checks
npm run bench                                                # current arranger, all songs, solo_ttbb,ttbb,satb,tb
npm run bench -- --adapter oracle --synth-only               # back end alone on perfect input
npm run bench -- --reuse-analysis                            # back-end iteration: reuse saved front-end output
npm run bench -- --analysis-from bench/results/baseline/analysis   # back-end branches: baseline front end, no models (≈5 s)
npm run bench -- --songs twinkle,four_chord_rock --voicings solo_ttbb --out /tmp/x
```

Output goes to `bench/out/<adapter>/`: `results.json` (everything), `summary.md` (tables), `<song>.<voicing>.musicxml` and `analysis/<song>.json`.

**A strategy branch** adds `bench/adapters/<name>.js` implementing the contract documented at the top of `adapters/baseline.js`: `setup()` and `run()` returning per-voicing `{ musicXml, melodyPart, transpose, toSeconds, key }` plus optional front-end `diagnostics`. If the branch keeps `arrangeAudio`/`arrangeSong` signatures, the baseline adapter works unchanged. Then commit `bench/results/<name>/` the way `bench/results/baseline/` is committed.

**Runtime is noisy on a shared laptop.** In the baseline run, `parini_na` took 90 s; alone, it took 42 s. Load average was 8–14 from other processes. Compare runtimes only from back-to-back runs on an idle machine. The production target is the 16-core no-AVX worker VM; its current cost is ≈1× real time ("a 2½-minute song takes about two minutes", worker README).

For a fair comparison:

- Same machine.
- Same `bench/data` (rebuild with the same commit of `build-set.js`).
- Same voicings.
- Compare `aggregate` blocks.
- For LLM strategies, average 2–3 runs.

---

## 4. Baseline results

Run on 2026-11-15:

- **Machine:** Intel i9-9880H (8 cores / 16 threads), macOS, Node 22. No GPU. onnxruntime-web, because there is no onnxruntime-node build for Intel macOS. TF.js on wasm.
- **Commands:** `npm run bench` (baseline) and `npm run bench -- --adapter oracle --synth-only`.
- **Data:** full results in `worker/arranger/bench/results/{baseline,oracle}/` (`results.json`, `summary.md`, every MusicXML, and the baseline's `analysis/` for reuse).

### 4.1 Front end (synthetic songs, raw output before the arranger)

| song | melody RPA | RCA | voicing recall | false alarm | note F1 ±50 ms | note F1 ±150 ms | chord root | majmin | beat F |
|---|---|---|---|---|---|---|---|---|---|
| amazing_grace | 0.552 | 0.552 | 0.56 | 0.058 | 0.244 | 0.353 | 0.997 | 0.997 | 0.995 |
| ode_to_joy | 0.609 | 0.718 | 0.753 | 0.058 | 0.381 | 0.45 | 0.994 | 0.994 | 0.996 |
| twinkle | 0.682 | 0.724 | 0.741 | 0.019 | 0.361 | 0.525 | 0.992 | 0.992 | 0.995 |
| four_chord_rock | 0.495 | 0.602 | 0.609 | 0.109 | 0.094 | 0.275 | 0.994 | 0.994 | 0.996 |
| rising_sun (6/8) | 0.811 | 0.827 | 0.841 | 0.078 | 0.484 | 0.607 | 0.995 | 0.995 | **0.398** |
| because | 0.797 | 0.805 | 0.862 | 0.099 | 0.263 | 0.411 | 0.81 | 0.924 | 0.996 |
| **mean** | **0.658** | **0.705** | 0.728 | 0.07 | **0.304** | **0.437** | 0.964 | 0.983 | 0.896 |

### 4.2 The arrangement, by voicing (means)

Melody and chords are over the 6 synthetic songs. Score metrics are over all 9 songs, including the 3 real recordings.

| | solo_ttbb | ttbb | satb | tb | **oracle solo_ttbb** | oracle satb |
|---|---|---|---|---|---|---|
| written tune RPA / RCA | 0.701 / 0.769 | 0.699 / 0.769 | 0.699 / 0.769 | 0.699 / 0.769 | 0.969 / 0.969 | 0.969 / 0.969 |
| written tune note F1 ±150 ms | 0.603 | 0.601 | 0.601 | 0.601 | 0.951 | 0.951 |
| chord **symbols** root / majmin | 0.780 / 0.768 | same | same | same | 0.931 / 0.936 | 0.931 / 0.936 |
| harmony **sung** root / majmin | 0.903 / 0.891 | 0.895 / 0.884 | 0.901 / 0.892 | 0.857 / 0.778 | 0.969 / 0.968 | 0.969 / 0.968 |
| key (MIREX) | 0.917 | 0.917 | 0.917 | 0.917 | 0.917 | 0.917 |
| bars valid | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 |
| range out (backing) | 0 | 0 | 0 | 0 | 0 | 0 |
| **parallels / 100** | **49.1** | 1.85 | 0.96 | 0.54 | **66.3** | 1.18 |
| crossing / spacing | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| harsh (m2/M7) share | 0.072 | 0.060 | 0.061 | 0.018 | 0.024 | 0.018 |
| mean leap (backing, st) | 3.10 | 1.36 | 1.27 | 2.09 | 4.04 | 1.36 |
| short notes, lead | 0.064 | 0.064 | 0.064 | 0.064 | 0.003 | 0.003 |
| rests / bar, lead | 0.382 | 0.382 | 0.382 | 0.382 | 0.110 | 0.110 |
| notes / bar, backing | 1.61 | 3.55 | 3.55 | 3.55 | 1.38 | 2.88 |
| backing in chord | 0.854 | 0.901 | 0.904 | 0.921 | 0.975 | 0.979 |

**Real recordings, `solo_ttbb`** (no truth):

| song | parallels/100 | harsh | rests/bar (lead) | short notes (lead) | backing in chord |
|---|---|---|---|---|---|
| love_in_vain | 45.5 | 0.13 | 0.65 | 0.15 | 0.74 |
| welcome_to_the_war | 70.0 | 0.14 | 0.35 | 0.03 | 0.73 |
| parini_na | 27.0 | 0.16 | 0.60 | 0.18 | 0.82 |

**Runtime** (wall time per song, whole pipeline):

- RTF 0.75–1.1 on the synthetic songs and ≈1.0 on the real ones. Mean 1.14 is inflated by `parini_na` at 2.7 under load; it measured 1.28 alone.
- Separation is ≈60% of the time, Basic Pitch on the vocals ≈15%, Basic Pitch on the mix ≈15%, beats ≈3%.
- `arrangeSong` takes < 1 s for all four voicings.

### 4.3 What the numbers say

1. **The melody is the biggest front-end loss.**
   - Only 73% of sung frames are detected at all, and note F1 is 0.30 at ±50 ms (0.44 at ±150 ms). On the distorted-guitar song the figures are 0.61 and 0.09.
   - With the truth melody (oracle), the written tune is near-perfect (0.97 RPA), so the loss is upstream of `arrangeSong`.
   - The `rising_sun` exception is compound meter (below).
   - **This supports Strategy A** (an f0 tracker plus segmentation).
2. **The arranger throws away chord accuracy it had.**
   - Raw beat chords: 0.96 root.
   - Re-heard chords (`songChords`), as sung: 0.90. As written in the symbols: 0.78.
   - Even with perfect input, symbols reach only 0.93, while the sung harmony reaches 0.97.
   - Two causes:
     - (a) the bar/half-bar change restriction plus the major-scale prior (`because`, a C#-minor song with diminished chords, falls to 0.59);
     - (b) **chord symbols are placed at the next note or rest, not on their beat**: `partXml` writes `<harmony>` without `<offset>`.
   - Cause (b) is a straightforward bug to fix in any branch.
3. **`solo_ttbb`'s backing breaks voice leading by construction.**
   - `blockChord` moves the whole close-position stack in parallel: 49 parallel 5ths/8ves per 100 transitions, 66 on perfect input.
   - The Viterbi voicings of TTBB/SATB/TB stay at 0.5–2.
   - All voicings have zero range, crossing and spacing violations. The real gap is texture: the backing sings 1.4–1.6 chords a bar in `solo_ttbb`, and in the homophonic voicings it just shadows the tune's rhythm (3.6 notes a bar).
   - **This supports Strategies B and C.**
4. **Compound meter isn't handled.**
   - Beat This! locks to a different metrical level on 6/8 (beat F 0.40).
   - The score is always written in X/4 on a sixteenth grid, so even the oracle tune drops to 0.82 RPA and 0.71 note F1 on `rising_sun`.
   - Worth a small fix in whichever back end wins: detect ternary subdivision and write 6/8 or 12/8.
5. **Key estimation is fine** (0.92). The miss is a fifth error on `ode_to_joy`.
6. **Real recordings look worse than the synthetic set on every score-side metric:**
   - harsh intervals 0.13–0.16 vs 0.07;
   - backing in chord 0.73–0.82 vs 0.85–0.95;
   - lead rests/bar up to 0.65.

   That is consistent with the known full-mix chord and melody weaknesses that the clean synthetic band under-represents. Annotating the real songs (§3) would let the bench quantify it.
