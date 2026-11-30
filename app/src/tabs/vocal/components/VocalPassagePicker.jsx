import { ArrowRightToLine, Bookmark, BookmarkCheck, Repeat, X } from 'lucide-react'
import { isWholeSong, selectionLabel, toEnd } from '../practice/barSelection.js'

/**
 * The practice passage, in the player dock (change: add-vocal-segment-library).
 * Bars are picked on the score (a tap, Shift-click or a mouse drag; see
 * practice/barSelection.js) or with the From / To lists here, which also
 * read the selection back and are the keyboard way to pick. With bars
 * picked it says which, and offers: repeat them (Listen), stretch them to the
 * end of the song, save them to the practice library, and clear them (Esc).
 * The dock's Play and Sing buttons then play and record just those bars.
 *
 * `selection` is the passage on screen ({ first, last, loop, start, end }) or
 * null for the whole song; `onChange(next | null)` sets it. `saved` is the
 * library's section for exactly these bars, if any; `onSave()` saves them.
 */
export default function VocalPassagePicker({ bars, selection, onChange, disabled, saved = null, onSave = null, saving = false, canLoop = true }) {
  if (!bars.length) return null
  const first = selection?.first ?? bars[0].number
  const last = selection?.last ?? bars.at(-1).number
  const loop = selection?.loop ?? false
  const label = selectionLabel(selection)
  const set = (next) => onChange(next && isWholeSong(next, bars) && !next.loop ? null : next)
  return (
    <div className={`v-passage${selection ? ' v-passage--active' : ''}`} role="group" aria-label="Practice passage">
      <span className="v-passage__state" aria-live="polite">
        {selection ? (
          <>
            <b>{label}</b>
            {loop && canLoop && <span className="v-passage__badge">on repeat</span>}
          </>
        ) : (
          <span className="v-passage__hint">Tap a bar on the score to play or sing from there</span>
        )}
      </span>
      <fieldset className="v-passage__range" disabled={disabled}>
        <legend className="v-passage__sr">Bars to practise</legend>
        <label>
          From
          <select
            value={first}
            onChange={(event) => {
              const next = Number(event.target.value)
              set({ first: next, last: Math.max(next, last), loop })
            }}
          >
            {bars.map(({ number }) => (
              <option key={number} value={number}>
                {number === 0 ? 'Pickup' : number}
              </option>
            ))}
          </select>
        </label>
        <label>
          to
          <select
            value={last}
            onChange={(event) => {
              const next = Number(event.target.value)
              set({ first: Math.min(first, next), last: next, loop })
            }}
          >
            {bars.map(({ number }) => (
              <option key={number} value={number}>
                {number === 0 ? 'Pickup' : number}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      {selection && (
        <span className="v-passage__actions">
          {canLoop && (
            <button
              type="button"
              className="v-passage__btn"
              aria-pressed={loop}
              disabled={disabled}
              onClick={() => onChange({ ...selection, loop: !loop })}
              title={loop ? 'Play these bars once' : 'Play these bars over and over'}
            >
              <Repeat size="1em" aria-hidden="true" /> Loop
            </button>
          )}
          {last !== bars.at(-1).number && (
            <button
              type="button"
              className="v-passage__btn"
              disabled={disabled}
              onClick={() => onChange(toEnd(selection, bars))}
              title="Carry on from here to the end of the song"
            >
              <ArrowRightToLine size="1em" aria-hidden="true" /> To end
            </button>
          )}
          {onSave && (
            <button
              type="button"
              className="v-passage__btn"
              disabled={Boolean(saved) || saving}
              onClick={onSave}
              title={saved ? `In your practice library as “${saved.name}”` : 'Keep these bars in your practice library'}
            >
              {saved ? <BookmarkCheck size="1em" aria-hidden="true" /> : <Bookmark size="1em" aria-hidden="true" />}{' '}
              {saved ? 'Saved' : saving ? 'Saving…' : 'Save'}
            </button>
          )}
          <button
            type="button"
            className="v-passage__btn v-passage__btn--clear"
            disabled={disabled}
            onClick={() => onChange(null)}
            aria-label="Clear the selected bars (Esc)"
            title="Back to the whole song (Esc)"
          >
            <X size="1em" aria-hidden="true" />
          </button>
        </span>
      )}
    </div>
  )
}
