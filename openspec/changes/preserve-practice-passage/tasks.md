## 1. Passage state and playback

- [x] 1.1 Trace score selection, saved passages, mode-specific ranges, backing playback, and take review entry points in both workspaces.
- [x] 1.2 Keep the selected range at workspace level and map it into Listen, Wait for me, and Trouble spots. Keep repeat separate from the selected bounds.
- [x] 1.3 Preserve the selection across review and retry, and keep recording playback independent. Preserve compatible part and tempo settings.
- [x] 1.4 Show the active range consistently and handle clearing, score changes, and incompatible backing sources.

## 2. Verification

- [x] 2.1 Add Guitar and Vocal regression coverage for Listen → Wait for me → Trouble spots → Listen, review and seek → Retry passage, repeat disabled, and an explicit clear.
- [ ] 2.2 Verify different songs cannot inherit the old range and an unmappable score change gives actionable feedback.
- [ ] 2.3 On a phone, select bars 5–8, slow down, listen, record, review, and retry in each instrument. Check that nobody has to reselect the passage and that the score and range controls remain usable.
