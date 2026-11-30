import { Bookmark, Play, Trash2, Trophy, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import './PracticeSectionLibrary.css'
import { MASTERY_SCORE, MASTERY_TAKES, sectionStats, sortSections } from '../tabs/shared/sectionLibrary.js'
import { spotLabel } from '../tabs/vocal/practice/takeSummary.js'

const SORTS = [
  { id: 'worst', label: 'Needs work first' },
  { id: 'recent', label: 'Recently practised' },
  { id: 'song', label: 'By song' },
]

function ordered(sections, sort) {
  if (sort === 'recent') return [...sections].sort((a, b) => sectionStats(b).lastAt - sectionStats(a).lastAt)
  if (sort === 'song') {
    return [...sections].sort(
      (a, b) => a.songTitle.localeCompare(b.songTitle) || (a.partName ?? '').localeCompare(b.partName ?? '') || a.first - b.first,
    )
  }
  return sortSections(sections)
}

const pct = (n) => (n === null ? '—' : `${Math.round(n)}%`)

/** The latest scores as a small line (0–100 bottom to top), the newest dot filled. */
function Trend({ scores }) {
  if (scores.length < 2) return <span className="section-lib__trend section-lib__trend--empty">{scores.length ? 'one try' : 'not sung yet'}</span>
  const w = 72
  const h = 22
  const step = w / (scores.length - 1)
  const y = (s) => (h - 2 - (s / 100) * (h - 4)).toFixed(1)
  const points = scores.map((s, i) => `${(i * step).toFixed(1)},${y(s)}`).join(' ')
  const rising = scores.at(-1) >= scores[0]
  return (
    <svg
      className={`section-lib__trend section-lib__trend--${rising ? 'up' : 'down'}`}
      viewBox={`-3 0 ${w + 6} ${h}`}
      width={w + 6}
      height={h}
      role="img"
      aria-label={`Last ${scores.length} tries: ${scores.map((s) => Math.round(s)).join(', ')}%`}
    >
      <line x1="0" x2={w} y1={y(MASTERY_SCORE)} y2={y(MASTERY_SCORE)} className="section-lib__trend-goal" />
      <polyline points={points} />
      <circle cx={((scores.length - 1) * step).toFixed(1)} cy={y(scores.at(-1))} r="2.6" />
    </svg>
  )
}

/**
 * The practice library (change: add-vocal-segment-library): every saved
 * section across the person's songs, worst first by default, mastered ones
 * after the rest. Each row names the song, part and bars, shows the last and
 * best score, how often it was sung and the trend, and opens the song at
 * those bars (`onOpen(section)`), ready to loop or record. Shared shape for
 * both instruments (CLAUDE.md invariant 7): the data is instrument-neutral
 * (tabs/shared/sectionLibrary.js); only the Vocal tab fills it today.
 */
export default function PracticeSectionLibrary({ sections, ready = true, offline = false, error = null, signedIn = false, onOpen, onMaster, onRemove, title = 'Practice library' }) {
  const [sort, setSort] = useState('worst')
  const [confirming, setConfirming] = useState(null)
  const list = useMemo(() => ordered(sections, sort), [sections, sort])
  const working = sections.filter((s) => !s.masteredAt).length

  return (
    <section className="section-lib" aria-label={title ?? 'Practice library'}>
      <header className="section-lib__head">
        <div>
          {title && <h2 className="section-lib__title">{title}</h2>}
          <p className="section-lib__intro">
            {sections.length
              ? `${working} section${working === 1 ? '' : 's'} to work on${sections.length > working ? `, ${sections.length - working} mastered` : ''}. Open one to loop it or sing it again; every take of those bars counts here.`
              : 'The bars you want to come back to, from every song.'}
          </p>
        </div>
        {sections.length > 1 && (
          <label className="section-lib__sort">
            Sort
            <select value={sort} onChange={(event) => setSort(event.target.value)}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {offline && <p className="section-lib__notice" role="status">Showing the copy on this device: your account couldn’t be reached.</p>}
      {error && <p className="section-lib__notice section-lib__notice--error" role="alert">{error}</p>}
      {!signedIn && sections.length > 0 && (
        <p className="section-lib__notice">Kept on this device. Sign in on Home to keep them on your account; they move there when you do.</p>
      )}

      {!ready && !sections.length ? (
        <p className="section-lib__empty">Loading your library…</p>
      ) : !sections.length ? (
        <div className="section-lib__empty">
          <span className="section-lib__empty-icon" aria-hidden="true">
            <Bookmark size="1.4em" />
          </span>
          <p>
            <strong>Nothing saved yet.</strong> After you sing a take, tap <b>Save</b> beside a spot under “Go back to”. Or
            tap bars on the score and press <b>Save</b> in the player.
          </p>
          <p>Each section keeps your last and best score and how often you’ve sung it, so the ones that need work come first.</p>
        </div>
      ) : (
        <ol className="section-lib__list">
          {list.map((section) => {
            const stats = sectionStats(section)
            const range = spotLabel(section.first, section.last)
            return (
              <li key={section.id} className={`section-lib__item${stats.mastered ? ' section-lib__item--mastered' : ''}`}>
                <button type="button" className="section-lib__open" onClick={() => onOpen(section)} aria-label={`Practise ${range} of ${section.songTitle}`}>
                  <span className="section-lib__song">
                    {section.songTitle || 'Untitled song'}
                    {section.partName && <small> · {section.partName}</small>}
                  </span>
                  <span className="section-lib__name">
                    <b>{range}</b>
                    {section.note && <span className="section-lib__note"> · {section.note}</span>}
                    {stats.mastered && (
                      <span className="section-lib__badge">
                        <Trophy size="0.9em" aria-hidden="true" /> Mastered
                      </span>
                    )}
                  </span>
                  <span className="section-lib__stats">
                    <span>
                      last <b className={stats.last !== null && stats.last >= MASTERY_SCORE ? 'is-good' : undefined}>{pct(stats.last)}</b>
                    </span>
                    <span>
                      best <b>{pct(stats.best)}</b>
                    </span>
                    <span>
                      {stats.times} {stats.times === 1 ? 'try' : 'tries'}
                    </span>
                    <Trend scores={stats.trend} />
                    {!stats.mastered && stats.times > 0 && (
                      <span className="section-lib__progress" title={`Sing it at ${MASTERY_SCORE}% or more ${MASTERY_TAKES} times to master it`}>
                        {Math.min(stats.well, MASTERY_TAKES)}/{MASTERY_TAKES} at {MASTERY_SCORE}%+
                      </span>
                    )}
                  </span>
                  <span className="section-lib__go" aria-hidden="true">
                    <Play size="1em" /> Practise
                  </span>
                </button>
                <span className="section-lib__actions">
                  {stats.canMaster && (
                    <button type="button" className="section-lib__btn section-lib__btn--master" onClick={() => onMaster(section.id, true)}>
                      <Trophy size="1em" aria-hidden="true" /> Mark mastered
                    </button>
                  )}
                  {stats.mastered && (
                    <button type="button" className="section-lib__btn" onClick={() => onMaster(section.id, false)}>
                      <Undo2 size="1em" aria-hidden="true" /> Back to work on
                    </button>
                  )}
                  {confirming === section.id ? (
                    <button
                      type="button"
                      className="section-lib__btn section-lib__btn--danger"
                      onClick={() => {
                        setConfirming(null)
                        onRemove(section.id)
                      }}
                      onBlur={() => setConfirming(null)}
                    >
                      <Trash2 size="1em" aria-hidden="true" /> Remove?
                    </button>
                  ) : (
                    <button type="button" className="section-lib__btn section-lib__btn--icon" onClick={() => setConfirming(section.id)} aria-label={`Remove ${range} of ${section.songTitle}`}>
                      <Trash2 size="1em" aria-hidden="true" />
                    </button>
                  )}
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
