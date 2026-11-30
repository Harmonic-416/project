import './PlaybackControls.css'

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * `position`/`duration` are whatever the player's seek uses. `rate` (the
 * tempo, F37) turns them into the time the listener actually waits, so the
 * readout shows real time at a slowed tempo; leave it out when the player
 * already reports real time (alphaTab).
 *
 * `startLabel` ("Starting at bar 5") shows when a note was clicked to start from;
 * `onClearStart` goes back to the beginning.
 *
 * `audition` ({ label, onStop }) shows while parts are being auditioned
 * (playback/useAudition.js), with its own Stop; `hint` is a one-line
 * how-to for the score's clicks, shown while nothing is playing.
 */
function PlaybackControls({
  state,
  position,
  duration,
  rate = 1,
  onPlay,
  onPause,
  onStop,
  onSeek,
  startLabel,
  onClearStart,
  audition,
  hint,
  disabled,
}) {
  // 'counting' is the metronome's count-in before playback starts.
  const counting = state === 'counting'
  const isPlaying = state === 'playing' || counting

  return (
    <>
    <div className="playback-controls">
      <button
        type="button"
        className="playback-controls__button"
        onClick={isPlaying ? onPause : onPlay}
        disabled={disabled}
      >
        {isPlaying ? 'Pause' : 'Play'}
      </button>
      <button
        type="button"
        className="playback-controls__button playback-controls__button--secondary"
        onClick={onStop}
        disabled={disabled || ((state === 'idle' || state === 'stopped') && !audition)}
      >
        Stop
      </button>
      <input
        type="range"
        className="playback-controls__seek"
        min={0}
        max={duration || 0}
        step={0.01}
        value={Math.min(position, duration || 0)}
        onChange={(event) => onSeek(Number(event.target.value))}
        disabled={disabled || !duration || counting}
      />
      <span className="playback-controls__time">
        {counting ? 'Count-in…' : `${formatTime(position / rate)} / ${formatTime(duration / rate)}`}
      </span>
    </div>
    {startLabel && (
      <p className="playback-controls__start">
        <span className="playback-controls__start-dot" aria-hidden="true" />
        {startLabel}
        {!isPlaying && (
          <button type="button" className="playback-controls__start-clear" onClick={onClearStart}>
            Start from the beginning
          </button>
        )}
      </p>
    )}
    {audition ? (
      <p className="playback-controls__audition" role="status">
        <span className="playback-controls__audition-mark" aria-hidden="true" />
        {audition.label}
        <button type="button" className="playback-controls__start-clear" onClick={audition.onStop}>
          Stop listening
        </button>
        <kbd className="playback-controls__key">Esc</kbd>
      </p>
    ) : (
      hint && !isPlaying && <p className="playback-controls__hint">{hint}</p>
    )}
    </>
  )
}

export default PlaybackControls
