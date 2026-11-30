import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import { extractScoreModel } from '../notation/scoreModel.js'

/**
 * The score model of the whole score, every part in it, for auditioning a
 * part the viewer isn't showing (practising "by myself" shows only your
 * part). Rendered once, off screen and on demand, and kept for the last
 * score asked about. Times match the on-screen model's, since both come
 * from the same file's tempo marks (notation/partFilter.js copies them).
 */

let cached = { xml: null, promise: null }

export function loadFullScoreModel(xml) {
  if (cached.xml === xml && cached.promise) return cached.promise
  const promise = (async () => {
    const host = document.createElement('div')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = 'position:absolute;left:-100000px;top:0;width:1200px;visibility:hidden;pointer-events:none'
    document.body.appendChild(host)
    try {
      const osmd = new OpenSheetMusicDisplay(host, {
        autoResize: false,
        backend: 'svg',
        drawTitle: false,
        drawComposer: false,
        drawLyricist: false,
        drawCredits: false,
        drawLyrics: false,
        renderSingleHorizontalStaffline: true,
        followCursor: false,
      })
      await osmd.load(xml)
      osmd.render() // the cursor that walks the score needs a rendered score
      const model = extractScoreModel(osmd)
      osmd.clear()
      return model
    } finally {
      host.remove()
    }
  })()
  cached = { xml, promise }
  promise.catch(() => {
    if (cached.promise === promise) cached = { xml: null, promise: null }
  })
  return promise
}
