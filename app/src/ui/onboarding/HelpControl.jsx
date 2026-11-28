import { useRef, useState } from 'react'
import { useOnboarding } from './useOnboarding.js'
import { TIPS } from './tips.js'

export default function HelpControl() {
  const guide = useOnboarding()
  const [openScope, setOpenScope] = useState(null)
  const trigger = useRef(null)
  if (!guide) return null
  const scope = guide.screenTips
  const open = openScope?.length === scope.length && scope.every((surface, index) => surface === openScope[index])
  const close = () => { setOpenScope(null); trigger.current?.focus() }
  return (
    <div className="onboarding-help" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpenScope(null)
    }} onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }}>
      <button ref={trigger} type="button" className="practice-header__sound" aria-label="Practice help"
        aria-expanded={guide.screenTips.length > 1 ? open : Boolean(guide.replayingTip)}
        disabled={!guide.screenTips.length || guide.guidancePaused}
        onClick={() => {
          guide.markActive()
          if (guide.screenTips.length === 1) {
            if (guide.replayingTip) guide.closeTip()
            else guide.showCurrentTip(guide.screenTips[0])
          } else {
            setOpenScope(open ? null : scope)
          }
        }}>
        ?
        {guide.stuck && <span className="onboarding-dot" aria-hidden="true" />}
      </button>
      <span className="onboarding-announcement" role="status">{guide.stuck ? 'Practice help is available.' : ''}</span>
      {open && guide.screenTips.length > 1 && (
        <div className="onboarding-card onboarding-help-panel" aria-label="Practice help">
          {guide.screenTips.map((surface) => (
            <button key={surface.id} type="button" disabled={guide.guidancePaused}
              onClick={() => { guide.showCurrentTip(surface); close() }}>{TIPS[surface.id].title}</button>
          ))}
        </div>
      )}
    </div>
  )
}
