/**
 * The bench's test set.
 *
 * `synth` songs are rendered from scores in this repo (build-set.js): the
 * melody sung by a formant-synthesised voice (lib/synth.js) over an
 * accompaniment played by FluidSynth from the chords, so the truth —
 * melody notes, chords, beats, key — is known exactly. Chord strings are
 * per measure: 'C' for the whole bar, 'C G@2' for C then G from beat 2
 * (quarter notes from the bar line), 'N' for no chord.
 *
 * `real` songs are freely licensed recordings from Wikimedia Commons
 * (no melody/chord truth: they get the score-side metrics only). Never
 * YouTube. The audio is downloaded by build-set.js and checked against
 * its sha256.
 */

const REPO = new URL('../../../', import.meta.url)
export const repoFile = (path) => new URL(path, REPO)

export const SYNTH = [
  {
    id: 'amazing_grace',
    title: 'Amazing Grace',
    source: { kind: 'musicxml', path: 'app/public/midi-files/amazing-grace.musicxml' },
    license: 'Traditional (public domain); score from this repo',
    key: { tonic: 0, minor: false },
    bpm: 80,
    repeat: 2,
    style: 'folk',
    chords: ['N', 'C', 'C', 'F', 'C', 'C', 'C G@2', 'G', 'G', 'C', 'C', 'F', 'C', 'C', 'C G@2', 'C'],
  },
  {
    id: 'ode_to_joy',
    title: 'Ode to Joy',
    source: { kind: 'musicxml', path: 'app/public/midi-files/ode-to-joy.musicxml' },
    license: 'Beethoven (public domain); score from this repo',
    key: { tonic: 0, minor: false },
    bpm: 112,
    repeat: 4,
    style: 'piano',
    chords: ['C', 'G', 'C', 'G', 'C', 'G', 'C', 'G C@2'],
  },
  {
    id: 'twinkle',
    title: 'Twinkle Twinkle Little Star',
    source: { kind: 'musicxml', path: 'supabase/seed/notation/twinkle-twinkle.musicxml' },
    license: 'Traditional (public domain); score from this repo',
    key: { tonic: 0, minor: false },
    bpm: 100,
    repeat: 2,
    style: 'pop',
    transpose: 2, // D major, so not every song is in C
    chords: ['C', 'F C@2', 'F C@2', 'G C@2', 'C F@2', 'C G@2', 'C F@2', 'C G@2', 'C', 'F C@2', 'F C@2', 'G C@2'],
  },
  {
    id: 'four_chord_rock',
    title: 'Four-Chord Rock (vi–IV–I–V)',
    source: { kind: 'harmony', path: 'app/public/guitar-songs/four-chord-strum.musicxml' },
    license: 'Chord progression from this repo; melody generated (seeded)',
    key: { tonic: 7, minor: false },
    bpm: 104,
    repeat: 4,
    style: 'rock',
    seed: 7,
  },
  {
    id: 'rising_sun',
    title: 'House of the Rising Sun (6/8 progression)',
    source: { kind: 'harmony', path: 'app/public/guitar-songs/house-of-the-rising-sun.musicxml' },
    license: 'Traditional progression from this repo; melody generated (seeded)',
    key: { tonic: 9, minor: true },
    bpm: 84, // quarter notes; a 6/8 bar is three of them
    repeat: 2,
    style: 'arpeggio',
    seed: 3,
  },
  {
    id: 'because',
    title: 'Because (excerpt, from the repo MIDI)',
    source: { kind: 'midi', path: 'app/public/midi-files/because.mid', melodyTrack: 0, accompaniment: [2, 4, 6], bassTrack: 6 },
    license: 'Lennon–McCartney composition (copyrighted); MIDI already in this repo; rendered locally for evaluation only, not distributed',
    key: { tonic: 1, minor: true }, // C# minor (the MIDI's signature says E major, the song centres on C#m)
    maxSeconds: 75,
    style: 'strings',
  },
]

export const REAL = [
  {
    id: 'love_in_vain',
    title: 'Love In Vain Blues — Colin Ross Band (2004)',
    url: 'https://upload.wikimedia.org/wikipedia/commons/3/3a/Love_In_Vain_Blues_-_Colin_Ross_Band%2C_2004.ogg',
    page: 'https://commons.wikimedia.org/wiki/File:Love_In_Vain_Blues_-_Colin_Ross_Band,_2004.ogg',
    license: 'CC BY-SA 3.0 (Colin Ross)',
    ext: 'ogg',
    sha256: 'e61eb3799193833afb3a94bdc19a305f9dcc73bdbeb063b6ae0ab35ff726ea2b',
  },
  {
    id: 'welcome_to_the_war',
    title: "Welcome to the War (It's Over) — G. B. Chew & T. R. Tarkelly",
    url: 'https://upload.wikimedia.org/wikipedia/commons/3/3d/Welcome_to_the_War_%28It%27s_Over%29.ogg',
    page: "https://commons.wikimedia.org/wiki/File:Welcome_to_the_War_(It's_Over).ogg",
    license: 'CC BY-SA 3.0 (Geoffrey Benjamin Chew, Timothy Ray Tarkelly)',
    ext: 'ogg',
    sha256: '4211234f150a943babb872c4fd4f6baaa7278c6e84cf216d4283baed3d893603',
  },
  {
    id: 'parini_na',
    title: 'Parini Na! (sample) — Clark Aranilla',
    url: 'https://upload.wikimedia.org/wikipedia/commons/2/2d/Parini_Na%21_by_Clark_Aranilla.ogg',
    page: 'https://commons.wikimedia.org/wiki/File:Parini_Na!_by_Clark_Aranilla.ogg',
    license: 'CC BY-SA 4.0 (Clark Aranilla et al.)',
    ext: 'ogg',
    sha256: 'c4ab0391dd3ddf34d3fdc7b467b354921a33351b755a22a0fe99c79919e578c2',
  },
]
