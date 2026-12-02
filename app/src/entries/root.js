// The bare address: no screen of its own, it forwards to Vocal or Guitar
// (shell/appRoute.js says which, and why the query and hash travel along).
import { appPathFor, LAST_APP_KEY } from '../shell/appRoute.js'

let lastApp = null
try {
  lastApp = sessionStorage.getItem(LAST_APP_KEY)
} catch {
  // storage blocked: fall back to the default app
}
window.location.replace(appPathFor(window.location, lastApp))
