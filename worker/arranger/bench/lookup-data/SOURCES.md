# Lookup data: sources and coverage

Published lyrics and chord sheets for the arranger lookup experiment. Everything came from the web using the song title only, as it would for a user's song. Nothing was taken from `bench/truth/`, the `chords:` arrays in `songs.js`, or the score files. One file per song: `<id>.json` (contract in the task brief). Chord `at` is a character index into `text`. `at == text.length` means the chord falls after the last word, on a held note or the turnaround. Chord-only lines (intros, instrumentals) have `text: ""` and every `at` set to 0, so their order is the only information. `N` means no chord.

## Coverage

**In git: only the public-domain or lyric-free files** (amazing_grace, ode_to_joy, twinkle, four_chord_rock, parini_na, welcome_to_the_war). The rows for copyrighted songs (rising_sun as the Animals sing it, because, love_in_vain, weezer) describe files that were gathered for the experiment but are kept out of the repository: their lyric text is not ours to publish. Point `LOOKUP_DATA=<dir>` at a local folder to use them.

| id | lyrics | synced | chords | chord source key | caveat |
|---|---|---|---|---|---|
| amazing_grace | yes (PD hymn text) | no (on purpose) | yes, 3 sheets agree on shape | G (others D, E) | verse set/order of our recording unknown |
| ode_to_joy | yes (Schiller, German) | no | yes (Wikibooks ABC, syllable-exact) | C (orig. D) | which words (German / English hymn / none) is unknown |
| twinkle | yes (verse 1) | no | yes, 2 of 3 sheets agree | C | — |
| four_chord_rock | no | no | no | — | no identity; title gives vi-IV-I-V only |
| rising_sun | yes (Animals) | yes (LRCLIB) | yes (verse 1 only on sheet) | Am | generated tune: lyrics/timings won't match our audio; D vs Dm disagreement |
| because | yes (Beatles) | yes (LRCLIB) | yes, 2 independent sheets mostly agree | C#m | identified via lyric text inside the MIDI; our key may differ |
| love_in_vain | yes (R. Johnson, plain) | no | yes, but one source (mirrored twice) | G | it's a 2004 cover: key/order unknown |
| welcome_to_the_war | no | no | no | — | 2006 demo CD, nothing online |
| parini_na | no | no | no | — | Tagalog promo song, nothing online |
| weezer ("I Just Threw Out the Love of My Dreams") | yes | yes (LRCLIB) | yes, 3 sources agree on chords | A (or Ab: tuning disputed) | which release (158 s vs 148 s) is unknown |

**Totals (10 songs):** lyrics 7/10, synced 3/10, chords 7/10. Both lyrics and chords were found for every song with a real identity and a commercial or public-domain presence. Nothing was found for the two obscure Commons recordings or the synthetic exercise. This split is what production should expect: famous songs get found; home recordings, demos, regional and original songs don't.

Cross-check summary (details in each file's `notes`): sheets for the same song often sit in **different keys** (Amazing Grace: G/D/E; Because: C#m vs Am; Rising Sun: Am vs Dm; Weezer: A vs half-step-down tuning). They agree on harmonic **function** more than on chord colour (G vs G7, D vs Dm, extra passing chords). An aligner should treat the sheet as a transposable roman-numeral sequence plus word anchors, and choose the transposition by chroma fit.

## Production options

### Lyrics
- **LRCLIB** (lrclib.net): free, no API key, anonymous access, plain and LRC-synced lyrics, public database dumps. It asks for a client `User-Agent` and rate-limits per client (honour `Retry-After`). Constraint: LRCLIB is a user-contributed database. It does not license the lyrics, and the copyright stays with the publishers. Displaying full lyrics of copyrighted songs in a product is a publishing-rights question that LRCLIB does not settle. Using them internally to align and label audio is lower risk. Showing them to users is not covered.
- Licensed alternatives (Musixmatch, LyricFind) cost money and come with display rules. They're overkill for a class project and the right answer for a real product.
- Public-domain texts (hymns, nursery rhymes, Schiller) are free to use. Wikisource and Wikibooks are clean sources for them.

### Chords
- **Ultimate Guitar**: has the largest coverage but no public API, and its ToS forbid scraping. Don't use it.
- **Fan sheet mirrors** (guitartabs.cc, guitartabsexplorer, chordie, e-chords, chords-and-tabs.net): no API. The pages are user submissions marked "for private study, scholarship, or research". Scraping them for a product is the same problem as UG. They were fine for building this benchmark by hand. chords-and-tabs.net renders with JavaScript, so a plain fetch doesn't work.
- **Chordonomicon** (Hugging Face `ailsntua/Chordonomicon`, arXiv 2410.22046): about 666k songs of chord progressions with section labels and Spotify IDs. The current dataset card says **CC BY-NC 4.0** (non-commercial; earlier labels said MIT, so check again before use). It has **no lyrics**, so it gives no chord-to-word anchoring, only chords per section. It is a good offline fallback for "which progression does this song use", and is allowed for a student project with attribution.
- **Hooktheory** (TheoryTab, Trends API at api.hooktheory.com/v1, OAuth bearer token): the API has only two endpoints, next-chord probabilities and songs containing a progression. It does not return a song's full chord chart. A staff forum post called it personal use and throttled. The site ToS forbid bulk download of TheoryTab without a written licence. Coverage is small but very accurate (it covered the Weezer song, key A).
- **Chordify**: consumer freemium product with no public developer API. Its chords are audio-recognised, so it is not an independent "published sheet" anyway.
- Research corpora (McGill Billboard, Isophonics Beatles annotations): timed chords with permissive research licences, but a fixed small set of songs and no lyrics. Useful for evaluation, not for lookup.

## Recommendation

1. Lyrics: use **LRCLIB** (already in the worker). Look up by title + artist + duration. Prefer synced lyrics, and use them only internally as alignment anchors. Don't present copyrighted lyrics as product content without a licence.
2. Chords: no legally clean, word-anchored chord-sheet source with an API exists. For the product, take the **progression** from **Chordonomicon** (non-commercial, attribute it) when the song is in it. Get the word placement by aligning that progression to the audio chroma and the LRCLIB word timings, not from a scraped sheet.
3. Always fall back to the current audio-only pipeline. Coverage is a coin flip outside well-known songs (here: 7/10, and 0/3 for the obscure real recordings). Lookup should help when it hits and never be required.
4. If Hooktheory grants a licence, TheoryTab is the highest-quality source (chords and melody with key and timing) for popular songs. Ask them rather than scrape.
