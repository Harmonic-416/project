import { useRef } from 'react'
import './PracticeModes.css'
import './PartTabs.css'

const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP_PX = 10

/**
 * One tab per part in the score (named as in the uploaded file). Picking a
 * part shows and practises only that part (see AccompanimentToggle for
 * hearing the others). Only shown when there's more than one part.
 *
 * With `onAudition(partId)`, shift-clicking a tab (or a long press on a
 * touch screen) hears that part instead of picking it: it goes into, or out
 * of, the parts being auditioned (playback/useAudition.js). `audible` lists
 * the ids being heard, which get a sound mark.
 */
function PartTabs({ parts, selected, onSelect, disabled, audible = [], onAudition }) {
  const pressRef = useRef(null) // { timer, x, y, fired, id }
  if (parts.length < 2) return null

  const cancelPress = () => {
    if (pressRef.current && !pressRef.current.fired) {
      clearTimeout(pressRef.current.timer)
      pressRef.current = null
    }
  }

  const handlePointerDown = (event, id) => {
    if (event.pointerType === 'mouse' || !onAudition || disabled) return
    cancelPress()
    const press = { x: event.clientX, y: event.clientY, fired: false, id }
    press.timer = setTimeout(() => {
      press.fired = true
      navigator.vibrate?.(10)
      onAudition(id)
    }, LONG_PRESS_MS)
    pressRef.current = press
  }

  const handlePointerMove = (event) => {
    const press = pressRef.current
    if (press && !press.fired && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP_PX) {
      cancelPress()
    }
  }

  const handleClick = (event, id) => {
    if (pressRef.current?.fired) {
      pressRef.current = null // the click that ends a long press
      return
    }
    if (event.shiftKey && onAudition) {
      onAudition(id)
      return
    }
    onSelect(id)
  }

  return (
    <div className="part-tabs" role="tablist" aria-label="Part to practise">
      {parts.map((part) => {
        const heard = audible.includes(part.id)
        return (
          <button
            key={part.id}
            type="button"
            role="tab"
            className={`part-tabs__tab${heard ? ' part-tabs__tab--heard' : ''}${onAudition ? ' part-tabs__tab--auditionable' : ''}`}
            aria-selected={part.id === selected}
            aria-description={onAudition ? 'Shift-click or press and hold to hear this part' : undefined}
            title={onAudition ? `Shift-click (or press and hold) to hear ${part.name}` : undefined}
            disabled={disabled}
            onClick={(event) => handleClick(event, part.id)}
            onPointerDown={(event) => handlePointerDown(event, part.id)}
            onPointerMove={handlePointerMove}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
            onContextMenu={(event) => {
              if (pressRef.current) event.preventDefault()
            }}
          >
            {heard && <span className="part-tabs__sound" aria-label="playing" />}
            {part.name}
          </button>
        )
      })}
    </div>
  )
}

export default PartTabs
