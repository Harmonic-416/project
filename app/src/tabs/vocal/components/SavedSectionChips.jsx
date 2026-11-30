import { Bookmark, Library } from 'lucide-react'
import { sectionStats } from '../../shared/sectionLibrary.js'
import { spotLabel } from '../practice/takeSummary.js'

/**
 * This song's saved sections, under the score (change:
 * add-vocal-segment-library): one tap selects those bars, ready to play or
 * sing; each shows its last score. The library itself is one more tap away.
 */
export default function SavedSectionChips({ sections, selection, disabled, onPick, onOpenLibrary }) {
  return (
    <div className="v-saved" role="group" aria-label="Your saved sections of this song">
      <span className="v-saved__label">
        <Bookmark size="1em" aria-hidden="true" /> Saved
      </span>
      {sections.map((section) => {
        const stats = sectionStats(section)
        const active = selection?.first === section.first && selection?.last === section.last
        return (
          <button
            key={section.id}
            type="button"
            className="v-saved__chip"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onPick(section)}
            title={section.name}
          >
            {spotLabel(section.first, section.last)}
            {stats.last !== null && <small>{Math.round(stats.last)}%</small>}
            {stats.mastered && <small>★</small>}
          </button>
        )
      })}
      <button type="button" className="v-saved__more" onClick={onOpenLibrary}>
        <Library size="1em" aria-hidden="true" /> Library
      </button>
    </div>
  )
}
