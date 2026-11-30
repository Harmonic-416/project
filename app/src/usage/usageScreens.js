/**
 * Which usage screen (USAGE_SCREENS in src/lib/usage.ts) each part of the app
 * is. Kept here, next to the tracker, so the tabs only say where they are and
 * the names stay in one list the database also checks.
 */

const GUITAR_VIEWS = { learn: 'guitar.learn', exercises: 'guitar.exercises', tuner: 'guitar.tuner' }

/**
 * Guitar's own sections. Songs (`view` 'song') is left to GuitarSong, which
 * knows whether the library, a song, its sessions or a shared attempt is open,
 * so this returns null for it.
 */
export function guitarScreen(view) {
  return GUITAR_VIEWS[view] ?? null
}

/** Guitar → Songs: what GuitarSong is showing. */
export function guitarSongScreen({ shared = false, sessions = false, songOpen = false } = {}) {
  if (shared) return 'guitar.shared'
  if (sessions) return 'guitar.sessions'
  return songOpen ? 'guitar.song' : 'guitar.songs'
}

const VOCAL_SONG_VIEWS = {
  library: 'vocal.songs',
  search: 'vocal.songs',
  detail: 'vocal.song',
  sessions: 'vocal.sessions',
  sections: 'vocal.sections',
  shared: 'vocal.shared',
}

/** Vocal: the capsule section, and within Songs the view (VocalTab's `section` / `view`). */
export function vocalScreen(section, view) {
  if (section === 'learn') return 'vocal.learn'
  if (section === 'compose') return 'vocal.compose'
  return VOCAL_SONG_VIEWS[view] ?? 'vocal.songs'
}
