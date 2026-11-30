import './PracticeModes.css'

/**
 * "Line" / "Line + note": whether the singer's notes under the playhead light
 * up as it passes. The line alone is MuseScore's look; the lit note helps a
 * learner who loses the line find the note being sung.
 */
function NoteCueToggle({ on, onChange }) {
  return (
    <div className="practice-modes">
      <div className="practice-modes__options" role="group" aria-label="While it plays">
        <button type="button" className="practice-modes__option" aria-pressed={!on} onClick={() => onChange(false)}>
          Line
        </button>
        <button type="button" className="practice-modes__option" aria-pressed={on} onClick={() => onChange(true)}>
          Line + note
        </button>
      </div>
      <span className="practice-modes__hint">{on ? 'The note being sung lights up as the line passes' : 'Just the line moving across the music'}</span>
    </div>
  )
}

export default NoteCueToggle
