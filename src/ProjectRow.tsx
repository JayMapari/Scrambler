import { useState } from 'react'
import { ArrowRight, FolderOpen } from './icons'

function TrashBinIcon() {
  return (
    <svg
      className="bin-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <g className="bin-lid">
        <path d="M3 6h18" />
        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </g>
      <g className="bin-body">
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
        <path d="M10 11v6" />
        <path d="M14 11v6" />
      </g>
    </svg>
  )
}

export function ProjectRow({
  href,
  name,
  version,
  time,
  subtitle,
  busy = false,
  onDelete,
}: {
  href: string
  name: string
  version: number
  time: string
  subtitle?: string | null
  busy?: boolean
  onDelete: () => void | Promise<unknown>
}) {
  const [confirming, setConfirming] = useState(false)
  const meta = subtitle === undefined
    ? `Version ${version} · ${new Date(time).toLocaleString()}`
    : subtitle

  return (
    <div className="row project-row">
      <a href={href} className="project-link">
        <span className="project-icon"><FolderOpen size={20} aria-hidden="true" /></span>
        <span>
          {name}
          {meta && (
            <small className="block muted mt-1">
              {meta}
            </small>
          )}
        </span>
        <ArrowRight aria-hidden="true" />
      </a>
      <div className="project-actions">
        {confirming ? (
          <>
            <button
              type="button"
              className="btn small danger"
              disabled={busy}
              aria-label={`Confirm delete ${name}`}
              onClick={async () => {
                await onDelete()
                setConfirming(false)
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn small danger-ghost"
            disabled={busy}
            aria-label={`Delete ${name}`}
            title="Delete project"
            onClick={() => setConfirming(true)}
          >
            <TrashBinIcon />
          </button>
        )}
      </div>
    </div>
  )
}
