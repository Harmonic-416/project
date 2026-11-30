import './ReplayLibrary.css'
import { countSpots } from '../practice/replayLibrary.js'

const KIND_WORD = { missed: 'Missed', flat: 'Flat', sharp: 'Sharp', unsteady: 'Unsteady' }

/**
 * The replay library: the passages of the attempt that went badly, one row
 * each (practice/replayLibrary.js decides what a spot is). From a row the
 * singer can hear the passage, hear their own take of just those bars, loop
 * it to sing along, and re-record it; a spot that has been fixed stays in
 * the list, ticked.
 *
 * Purely presentational: RecordPanel owns the attempt, playback and mic.
 * `activity` is what is sounding right now, { spotId, what } with `what`
 * one of 'reference' | 'loop' | 'mine' | 'recording', or null.
 * `canPlayMine(spot)` says whether a recording of that spot is at hand.
 */
function ReplayLibrary({ spots, selectedId, activity, busy, canPlayMine, onSelect, onReference, onLoop, onMine, onRecord, onStop }) {
  if (!spots.length) return null
  const { open, resolved } = countSpots(spots)

  return (
    <section className="replay-library" aria-label="Replay library">
      <header className="replay-library__head">
        <h3 className="replay-library__title">Replay library</h3>
        <span className="replay-library__count">
          {open ? `${open} spot${open === 1 ? '' : 's'} to work on` : 'Every spot fixed'}
          {resolved > 0 && open > 0 ? ` · ${resolved} fixed` : ''}
        </span>
      </header>
      <ul className="replay-library__list">
        {spots.map((spot) => {
          const here = activity?.spotId === spot.id ? activity.what : null
          const done = spot.status === 'resolved'
          const blocked = busy && !here
          return (
            <li
              key={spot.id}
              className={`replay-spot replay-spot--${spot.status}${selectedId === spot.id ? ' replay-spot--selected' : ''}`}
            >
              <button
                type="button"
                className="replay-spot__what"
                aria-pressed={selectedId === spot.id}
                disabled={busy}
                onClick={() => onSelect(spot)}
                title="Show these bars on the score"
              >
                <span
                  className={`replay-spot__badge replay-spot__badge--${done ? 'resolved' : spot.kind}`}
                  role="img"
                  aria-label={done ? 'Fixed' : KIND_WORD[spot.kind]}
                  title={done ? 'Fixed' : KIND_WORD[spot.kind]}
                >
                  {done ? '✓' : ''}
                </span>
                <span className="replay-spot__bars">{spot.label}</span>
                <span className="replay-spot__detail">
                  {done ? (
                    <>
                      Fixed <s>{spot.baseline.detail}</s>
                    </>
                  ) : (
                    <>
                      {spot.detail}
                      {spot.status === 'improved' && <em className="replay-spot__trend"> · getting better</em>}
                    </>
                  )}
                  {spot.tries > 0 && !done && (
                    <span className="replay-spot__tries">
                      {' '}
                      · {spot.tries} retake{spot.tries === 1 ? '' : 's'}
                    </span>
                  )}
                </span>
              </button>
              <span className="replay-spot__actions">
                {here === 'recording' ? (
                  <button type="button" className="replay-spot__action replay-spot__action--stop" onClick={onStop}>
                    ■ Stop
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="replay-spot__action"
                      aria-pressed={here === 'reference'}
                      disabled={blocked}
                      onClick={() => (here === 'reference' ? onStop() : onReference(spot))}
                    >
                      {here === 'reference' ? '■ Stop' : '▶ Hear it'}
                    </button>
                    <button
                      type="button"
                      className="replay-spot__action"
                      aria-pressed={here === 'mine'}
                      disabled={blocked || !canPlayMine(spot)}
                      title={canPlayMine(spot) ? undefined : 'No recording of these bars'}
                      onClick={() => (here === 'mine' ? onStop() : onMine(spot))}
                    >
                      {here === 'mine' ? '■ Stop' : '▶ My take'}
                    </button>
                    <button
                      type="button"
                      className="replay-spot__action"
                      aria-pressed={here === 'loop'}
                      disabled={blocked}
                      onClick={() => (here === 'loop' ? onStop() : onLoop(spot))}
                    >
                      {here === 'loop' ? '■ Stop loop' : '⟲ Loop'}
                    </button>
                    <button
                      type="button"
                      className="replay-spot__action replay-spot__action--record"
                      disabled={busy}
                      onClick={() => onRecord(spot)}
                    >
                      ● {done ? 'Sing again' : 'Re-record'}
                    </button>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default ReplayLibrary
