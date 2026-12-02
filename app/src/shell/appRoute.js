/**
 * Harmonic is two apps on one site: Vocal at /vocal and Guitar at /guitar
 * (vocal.html and guitar.html, see vite.config.js and vercel.json). The bare
 * address has no screen of its own; its page (entries/root.js) only forwards
 * here.
 *
 * Everything that comes back to the bare address keeps working through that
 * forward:
 * - share and rehearsal links from before the split (/?attempt=…, with
 *   &instrument=guitar for a guitar one), and invite links (/?invite=…);
 * - sign-in. Supabase and Google return to the bare origin, which is what
 *   their allow-lists hold, with ?code= / ?error= / #access_token= /
 *   #id_token= on it. The app you signed in from wrote its name to
 *   sessionStorage (LAST_APP_KEY), which survives the round trip in the same
 *   tab, so you come back to it.
 * The query and hash are always carried over untouched.
 */

export const LAST_APP_KEY = 'harmonic.app'

export const APP_PATHS = { vocal: '/vocal', guitar: '/guitar' }

/** The app an instrument name belongs to: attempts say 'voice' or 'guitar'. */
export function appForInstrument(instrument) {
  return instrument === 'guitar' ? 'guitar' : 'vocal'
}

/** The other app. */
export function otherApp(app) {
  return app === 'guitar' ? 'vocal' : 'guitar'
}

/**
 * Which app an address at the bare site belongs to. A link that names guitar
 * goes to Guitar; anything else goes to the app this tab was last in, or
 * Vocal.
 */
export function appFor(search, lastApp) {
  if (new URLSearchParams(search).get('instrument') === 'guitar') return 'guitar'
  return lastApp === 'guitar' || lastApp === 'vocal' ? lastApp : 'vocal'
}

/** Where the bare address forwards to: the app's path plus the same query and hash. */
export function appPathFor({ search = '', hash = '' }, lastApp = null) {
  return `${APP_PATHS[appFor(search, lastApp)]}${search}${hash}`
}

/**
 * A share or rehearsal link that belongs to the other app (a guitar attempt
 * opened at /vocal, say): the other app's path with the same query, or null
 * when the link is this app's or the address has no such link.
 */
export function linkElsewhere(app, search) {
  const query = new URLSearchParams(search)
  if (!query.has('attempt') && !query.has('rehearsal')) return null
  const owner = query.get('instrument') === 'guitar' ? 'guitar' : 'vocal'
  return owner === app ? null : `${APP_PATHS[owner]}${search}`
}
