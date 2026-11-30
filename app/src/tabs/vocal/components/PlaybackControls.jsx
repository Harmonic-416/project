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
 * `rangeLabel` ("bars 5–8") names a selected passage on the Play button, so
 * it says what it will play.
 */
function PlaybackControls({ state, position, duration, startTime = 0, rate = 1, onPlay, onPause, onStop, onSeek, disabled, seekOnInput = false, rangeLabel = null }) {
  // 'counting' is the metronome's count-in before playback starts.
  const counting = state === 'counting'
  const isPlaying = state === 'playing' || counting
  const seek = (event) => onSeek(Number(event.currentTarget.value))

  return (
    <div className="playback-controls">
      <button
        type="button"
        className="playback-controls__button"
        onClick={isPlaying ? onPause : onPlay}
        disabled={disabled}
      >
        {isPlaying ? 'Pause' : 'Play'}
        {!isPlaying && rangeLabel && <span className="playback-controls__range"> {rangeLabel}</span>}
      </button>
      <button
        type="button"
        className="playback-controls__button playback-controls__button--secondary"
        onClick={onStop}
        disabled={disabled || state === 'idle' || state === 'stopped'}
      >
        Stop
      </button>
      <input
        type="range"
        className="playback-controls__seek"
        aria-label="Playback position"
        min={startTime}
        max={duration || 0}
        step={0.01}
        value={Math.max(startTime, Math.min(position, duration || 0))}
        onInput={seekOnInput ? seek : undefined}
        onChange={seekOnInput ? undefined : seek}
        disabled={disabled || !duration || counting}
      />
      <span className="playback-controls__time">
        {counting ? 'Count-in…' : `${formatTime(position / rate)} / ${formatTime(duration / rate)}`}
      </span>
    </div>
  )
}

export default PlaybackControls
