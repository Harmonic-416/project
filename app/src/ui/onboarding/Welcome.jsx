import { useEffect, useRef } from 'react'

// Each app welcomes you to itself (Harmonic is two apps: shell/AppShell.jsx).
// The first choice starts where a newcomer should begin, which the app knows
// from the destination: Guitar opens its tuner, Vocal its warm-up.
const COPY = {
  guitar: {
    title: 'Welcome to Harmonic Guitar',
    points: [
      ['Songs', 'Play along with tab and notation, and see what to repeat.'],
      ['Learn', 'Chord shapes, changes and strumming on the beat.'],
      ['Exercises', 'Ear training, rhythm and chord quizzes.'],
      ['Tuner', 'Tune up before you play.'],
    ],
    start: 'Tune up first',
  },
  vocal: {
    title: 'Welcome to Harmonic Vocal',
    points: [
      ['Songs', 'Sing a part from sheet music and see where you were off.'],
      ['Learn', 'Warm-ups, pitch, harmony, rhythm and solfège.'],
      ['Compose', 'Arrange a song for voices.'],
    ],
    start: 'Warm up first',
  },
}

export default function Welcome({ instrument = 'vocal', onChoice, onDismiss }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const copy = COPY[instrument] ?? COPY.vocal

  return (
    <dialog ref={dialog} className="onboarding-card onboarding-welcome" aria-labelledby="welcome-title"
      onCancel={(event) => { event.preventDefault(); onDismiss() }}>
      <div className="onboarding-heading">
        <h2 id="welcome-title">{copy.title}</h2>
        <button type="button" aria-label="Close welcome" onClick={onDismiss}>×</button>
      </div>
      <ul>
        {copy.points.map(([name, text]) => (
          <li key={name}><strong>{name}</strong> — {text}</li>
        ))}
      </ul>
      <p>Where do you want to start?</p>
      <div className="onboarding-actions">
        <button type="button" onClick={() => onChoice(instrument === 'guitar' ? 'guitar' : 'vocal')}>{copy.start}</button>
        <button type="button" onClick={() => onChoice('home')}>Just look around</button>
      </div>
    </dialog>
  )
}
