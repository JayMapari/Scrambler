import { useId, useMemo, useState } from 'react'
import { ChevronDown } from './icons'
import { effectiveStatus, type Review, type Status } from './model'
import './scope-tools.css'

interface ScopeToolsProps {
  review: Review
  source: string
  query: string
  status: Status | 'All'
  count: number
  onQuery: (value: string) => void
  onStatus: (value: Status | 'All') => void
  onJump: (id: number) => void
}

const statuses: (Status | 'All')[] = [
  'All', 'Needs review', 'Ambiguous', 'Conflicting', 'Confirmed',
  'Excluded', 'Unmentioned', 'Assumed',
]

interface Excerpt {
  start: number
  end: number
  ids: number[]
}

// Merge overlapping ranges rather than dropping one match or repeating source
// text. All cards remain reachable, including cards with identical evidence.
function linkedExcerpts(review: Review, source: string): Excerpt[] {
  const matches: Excerpt[] = []
  review.items.forEach((item, id) => {
    const excerpt = item.source
    if (!excerpt?.trim()) return
    let start = source.indexOf(excerpt)
    while (start !== -1) {
      matches.push({ start, end: start + excerpt.length, ids: [id] })
      start = source.indexOf(excerpt, start + 1)
    }
  })
  matches.sort((a, b) => a.start - b.start || b.end - a.end)
  const merged: Excerpt[] = []
  for (const match of matches) {
    const previous = merged[merged.length - 1]
    if (previous && match.start < previous.end) {
      previous.end = Math.max(previous.end, match.end)
      if (!previous.ids.includes(match.ids[0])) previous.ids.push(match.ids[0])
    } else {
      merged.push({ ...match, ids: [...match.ids] })
    }
  }
  return merged
}

export function ScopeTools({
  review, source, query, status, count, onQuery, onStatus, onJump,
}: ScopeToolsProps) {
  const uid = useId()
  const excerpts = useMemo(() => linkedExcerpts(review, source), [review, source])
  const [selection, setSelection] = useState<Excerpt | null>(null)
  // Ignore a chooser from a previous review/source, even if its offsets match.
  const selected = selection && excerpts.includes(selection) ? selection : null
  const active = query.length > 0 || status !== 'All'
  const statusCounts = useMemo(() => {
    const counts: Record<Status, number> = {
      'Needs review': 0,
      Ambiguous: 0,
      Conflicting: 0,
      Confirmed: 0,
      Excluded: 0,
      Unmentioned: 0,
      Assumed: 0,
    }
    for (const item of review.items) counts[effectiveStatus(item)] += 1
    return counts
  }, [review.items])
  const emptyMessage =
    status !== 'All' && statusCounts[status] === 0
      ? status === 'Confirmed'
        ? 'No confirmed requirements yet. Clear client statements and confirmed requirements appear here.'
        : status === 'Assumed'
          ? 'No assumed requirements in this version. Stated assumptions and AI inferences appear here.'
          : `No ${status.toLowerCase()} requirements in this version.`
      : 'No matching requirements. Try clearing the filters.'
  let cursor = 0

  return (
    <div className="scope-tools">
      <div className="scope-tools__filters" role="search" aria-label="Filter requirements">
        <label className="scope-tools__field" htmlFor={`${uid}-query`}>
          <span>Search requirements</span>
          <input
            id={`${uid}-query`}
            type="search"
            value={query}
            placeholder="Search requirements or source text"
            onChange={(event) => onQuery(event.currentTarget.value)}
          />
        </label>
        <label className="scope-tools__field" htmlFor={`${uid}-status`}>
          <span>Requirement status</span>
          <span className="scope-tools__select-wrap">
            <select
              id={`${uid}-status`}
              className="scope-tools__select"
              value={status}
              onChange={(event) => onStatus(event.currentTarget.value as Status | 'All')}
            >
              {statuses.map((value) => (
                <option
                  key={value}
                  value={value}
                  data-count={value === 'All' ? review.items.length : statusCounts[value]}
                >
                  {value === 'All' ? 'All statuses' : value}
                </option>
              ))}
            </select>
            <ChevronDown className="scope-tools__chevron" size={16} aria-hidden="true" />
          </span>
        </label>
        <button
          className="scope-tools__clear"
          type="button"
          disabled={!active}
          onClick={() => { onQuery(''); onStatus('All') }}
        >
          Clear filters
        </button>
        <p className="scope-tools__count" role="status" aria-live="polite" aria-atomic="true">
          {count === 0 ? emptyMessage :
            `${count} of ${review.items.length} requirements`}
        </p>
      </div>

      <details className="scope-tools__original" onToggle={(event) => {
        if (!event.currentTarget.open) setSelection(null)
      }}>
        <summary>Original description</summary>
        {excerpts.length > 0 && (
          <p className="scope-tools__hint">
            Select an excerpt to find its requirements.
          </p>
        )}
        <div className="scope-tools__source">
          {excerpts.map((excerpt) => {
            const before = source.slice(cursor, excerpt.start)
            cursor = excerpt.end
            const shared = excerpt.ids.length > 1
            return (
              <span key={excerpt.start}>
                {before}
                <button
                  className="scope-tools__excerpt"
                  type="button"
                  aria-label={shared
                    ? `Choose from ${excerpt.ids.length} linked requirements: ${source.slice(excerpt.start, excerpt.end)}`
                    : `Jump to requirement ${excerpt.ids[0] + 1}: ${source.slice(excerpt.start, excerpt.end)}`}
                  aria-expanded={shared ? selected === excerpt : undefined}
                  aria-controls={shared ? `${uid}-choices` : undefined}
                  onClick={() => {
                    if (shared) setSelection(selected === excerpt ? null : excerpt)
                    else { setSelection(null); onJump(excerpt.ids[0]) }
                  }}
                >{source.slice(excerpt.start, excerpt.end)}</button>
              </span>
            )
          })}
          {source.slice(cursor)}
        </div>
        <div id={`${uid}-choices`}>
          {selected && (
            <div className="scope-tools__choices" role="group" aria-labelledby={`${uid}-choices-label`}>
              <p id={`${uid}-choices-label`}>Choose a linked requirement</p>
              {selected.ids.map((id) => (
                <button type="button" key={id} onClick={() => onJump(id)}>
                  <span className="scope-tools__number">{id + 1}</span>
                  <span>{review.items[id].text}</span>
                  <span className="scope-tools__item-status">{review.items[id].status}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </details>
    </div>
  )
}
