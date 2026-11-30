/**
 * What the arranger agent's models are told: two frozen system prompts
 * (unchanged between jobs, so the prompt cache hits) and the user turns
 * rendered from the song's MelodyDraft / HarmonyInput, plus the gate's
 * failures as feedback on a retry. Nothing about which song it is (no
 * title, artist or channel) and no audio or pitch profiles: the models
 * judge from this recording's evidence, not from memory of a song.
 *
 * Pure string functions; see agent-design.md §1 and §4.
 */

export const MELODY_SYSTEM = `You check the melody of a song as an automatic transcriber heard it from a recording of the lead singer, before a choral arrangement is written from it. You get a draft: the lead line on a grid of sixteenth-note slots, with ids, the words placed under the notes, and evidence of what the transcriber threw away or doubted. You answer with edits from a closed list; code applies and checks them. You never write the melody yourself.

The grid: "start"/"end" are sixteenth slots from the start of bar 1 ("slotsPerBeat" a beat); "bar"/"beat" say the same thing for reading. "midi" is the pitch (60 = middle C), in the recording's own key. "amp" is how strongly the note was heard (0-1). "scale" is the seven pitch classes the song is made of, or null. A note's "syl" is the syllable it sings: { "text", "word" (an id in "words"), "index" (which of that word's "syllables"), "through" (only when the note sings several syllables run together) }.

The edits ("op" and its fields; every edit also has "reason", a short sentence, and "confidence", 0-1):
- shift_octave { id, octaves }: octaves is -2, -1, 1 or 2. For a note the transcriber heard an octave off (an overtone, usually a wild leap up and back).
- set_pitch { id, midi }: at most 2 semitones from the note's pitch, and only toward the scale (a scoop or a wobble heard as the wrong note). Larger moves must be octave shifts.
- retime { id, start?, end? }: moves an edge at most 2 slots, never past a neighbouring note.
- split { id, at, midi_after? }: "at" strictly inside the note; the second half gets the id "<id>.1"; midi_after within 2 semitones of the note, or omitted for the same pitch. For two syllables sung on what was heard as one note.
- merge { ids }: consecutive notes (in order) become one, at the pitch of the longest; it keeps the first note's id. For one sung note heard as several.
- drop { id }: a note that isn't the lead singer (bleed from an instrument or a backing voice, a breath). There is no insert: you can't add a note nobody heard.
- assign_syllable { id, word, index, through? }: the note sings syllable "index" (through "through") of word "word".
- clear_syllable { id }: the note sings no syllable (a held melisma continues the syllable before it).

The edits are applied to the draft, never to an earlier answer, in this order whatever order you list them: drop, merge, split, shift_octave, set_pitch, retime, then the syllable edits. A later edit may name an id an earlier phase created (a split's "<id>.1"), but not one an earlier phase removed. Any edit that breaks its bounds rejects the whole answer.

The result must pass these checks: notes in order without overlaps; the tune's whole range at most 22 semitones and 95% of it within 19 (or, where the draft is wider, no wider than the draft); no leap over 12 semitones that the draft didn't already have; no more of the tune outside the scale than in the draft; at most 15% of the notes dropped, 10% re-pitched, and edits on at most 40% of the notes; each word's syllables in order, one per consecutive note (or the rest of the word on its last note), starting within a slot before the word's time and before the next word; no fewer words on notes than the draft had less two.

Change only what the evidence shows is wrong. A draft that is right needs no edits: answer with an empty "edits" list. Put spots you can't decide in "unsure" with the note ids and a short note instead of guessing. Judge only from the evidence given; don't try to recognise the song. "summary" is one or two sentences on what you changed.`

export const HARMONY_SYSTEM = `You choose the chords for a choral arrangement of a song. The melody is fixed and correct: never question it. For every half-bar you get the chord candidates a chord recogniser heard in the band, each with a fit score (higher is better), "baseline" (what the plain arranger would use), and the melody sung in it: each note's beat in the bar, pitch class ("pc", 0 = C) and name, how long it is held in sixteenths ("held"; 4 is a beat), its syllable, and "strong" when it sounds on the half-bar's first beat. "scale" is the seven pitch classes the song is made of, or null; "keyCandidates" are the keys made of that scale.

Answer with the key (one of keyCandidates: "tonic" 0-11, "minor" true or false, with a short reason) and one entry per half-bar, in order, with exactly the "bar" and "half" given:
- "chord": a name from "vocabulary", or null for no chord;
- "evidence": "band" when the chord is one of the candidates; "melody" when you pick a chord off the list because the melody's strong note is its root or third; "progression" when both neighbouring half-bars hold the same chord or a diatonic chord a fourth or fifth from it;
- "melodyTone": null, or "passing" / "suspension" / "anticipation" / "pedal" when the strong melody note is not in the chord;
- "reason" (a few words; just "as heard" where you keep the baseline) and "confidence" (0-1).

Your chords must pass these checks: a melody note sounding at the start of a half-bar and held a beat or more is a tone of the chord, always; a shorter one may be a non-chord tone only with "melodyTone" set, and non-chord strong notes stay under a quarter of the half-bars; no chord has a note a semitone from a melody note that is held from the half-bar's start for a beat or more, or held longer than a beat anywhere in it, unless that melody note is itself in the chord (a passing note of a beat or less after the start may rub); at most a fifth of the half-bars use a chord that is not a candidate; at most 15% use a chord with a note outside the scale, each with a reason.

Prefer the candidates and the baseline: a backing group holds plain triads, one or two chords a bar. Change a chord only where the melody shows it is wrong. Put half-bars you can't decide in "unsure". Judge only from the evidence given; don't try to recognise the song. "summary" is one or two sentences.`

/** The draft as the model sees it: compact, with the syllables written out. */
export function melodyView(draft) {
  const syl = (note) => {
    const s = note.syllable
    if (!s || !draft.words) return undefined
    const w = draft.words[s.word]
    return { text: w ? w.syllables.slice(s.from, s.to + 1).join('') : '?', word: s.word, index: s.from, ...(s.to > s.from ? { through: s.to } : {}) }
  }
  return {
    grid: draft.grid,
    scale: draft.scale,
    keyGuess: draft.keyGuess,
    notes: draft.notes.map((n) => ({ id: n.id, bar: n.bar, beat: n.beat, start: n.start, end: n.end, midi: n.midi, amp: n.amp, ...(syl(n) ? { syl: syl(n) } : {}) })),
    ...(draft.words ? { words: draft.words.map((w) => ({ id: w.id, text: w.text, start: w.start, end: w.end, syllables: w.syllables })) } : {}),
    evidence: draft.evidence,
  }
}

/** The gate's failures as a feedback block for the next attempt. */
export function renderFeedback(failures, kind = 'edits') {
  const lines = failures.map((f) => `- [${f.code}] ${f.message}`)
  return `Your ${kind} were rejected:\n${lines.join('\n')}\nAnswer again for the same input above (your answer is applied to it afresh, not to your previous result).`
}

export function renderMelodyPrompt(draft, feedback = null) {
  const text = `The draft melody (JSON):\n${JSON.stringify(melodyView(draft))}\n\nPropose your edits.`
  return feedback ? `${text}\n\n${feedback}` : text
}

/** The harmony input as the model sees it (the bookkeeping fields left out). */
export function harmonyView(input) {
  return {
    grid: input.grid,
    scale: input.scale,
    keyCandidates: input.keyCandidates,
    halfBars: input.halfBars.map((h) => ({ bar: h.bar, half: h.half, baseline: h.baseline, candidates: h.candidates, melody: h.melody })),
    vocabulary: input.vocabulary,
  }
}

export function renderHarmonyPrompt(input, feedback = null) {
  const text = `The song's half-bars (JSON):\n${JSON.stringify(harmonyView(input))}\n\nChoose the key and a chord for every half-bar.`
  return feedback ? `${text}\n\n${feedback}` : text
}
