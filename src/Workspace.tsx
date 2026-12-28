import { useState } from 'react'
import { ArrowLeft, Check, Download, Printer } from './icons'
import {
  brief,
  defaultCriterion,
  hasOpenQuestion,
  respond,
  type Project,
  type Review,
  type Item,
} from './model'

const tabs = ['Scope', 'Questions', 'Acceptance', 'History', 'Brief'] as const
type Tab = (typeof tabs)[number]
type Commit = (change: string, before: string, after: string, edit: (draft: Review) => void) => void

export function Workspace({
  project: p,
  save,
}: {
  project: Project
  save: (project: Project) => void
}) {
  const latest = p.history.length - 1
  const [tab, setTab] = useState<Tab>('Scope')
  const [version, setVersion] = useState(latest)
  const [downloadError, setDownloadError] = useState(false)
  const current = p.history[latest]
  const demo = p.id === 'example'
  const open = current.questions.filter((q) => !q.answer)
  const approvals = current.items.filter((i) => i.criterion?.status === 'Proposed')
  const commit: Commit = (change, before, after, edit) => {
    const draft = structuredClone(current)
    edit(draft)
    save({
      ...p,
      history: [...p.history, { ...draft, change, before, after, time: new Date().toISOString() }],
    })
    setVersion(latest + 1)
  }
  return (
    <div className="workspace mx-auto">
      <div className="no-print">
        <div className="flex flex-wrap gap-4 items-center justify-between mb-6">
          <a href={demo ? '#' : '#projects'} className="link">
            <ArrowLeft size={16} />
            {demo ? 'Home' : 'My projects'}
          </a>
          {demo && (
            <a href="#new" className="btn small primary">
              Start a project
            </a>
          )}
        </div>
        <h1>{p.name}</h1>
        <p className="muted mt-2 mb-7">
          {demo
            ? 'Interactive example · Changes last until reload'
            : current.actor + ' · Saved locally'}{' '}
          · Version {latest + 1}
        </p>
        <div className="grid grid-cols-3 gap-2 sm:gap-4 stats">
          {['Open questions', 'Potential conflicts', 'Pending approvals'].map((label, i) => (
            <button
              key={label}
              className="panel text-left"
              onClick={() => setTab(i === 2 ? 'Acceptance' : 'Questions')}
            >
              <strong>
                {
                  [open.length, open.filter((q) => q.type === 'Conflict').length, approvals.length][
                    i
                  ]
                }
              </strong>
              {label}
            </button>
          ))}
        </div>
        <nav aria-label="Project" className="tabs flex flex-wrap">
          {tabs.map((t) => (
            <button aria-pressed={t === tab} key={t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
      </div>
      {tab === 'Scope' && (
        <>
          <details>
            <summary>Original description</summary>
            <p className="whitespace-pre-wrap">{p.source}</p>
          </details>
          {['Requested', 'Excluded', 'Unmentioned'].map((group) => {
            const rows = current.items
              .map((item, id) => ({ item, id }))
              .filter(
                ({ item }) =>
                  (['Excluded', 'Unmentioned'].includes(item.status)
                    ? item.status
                    : 'Requested') === group,
              )
            if (!rows.length) return null
            return (
              <section key={group}>
                <h3 className="my-5">{group}</h3>
                {rows.map(({ item, id }) => (
                  <ScopeItem
                    key={id + '-' + item.status}
                    {...{ item, id, commit }}
                    blocked={hasOpenQuestion(current, id)}
                    questions={() => setTab('Questions')}
                  />
                ))}
              </section>
            )
          })}
        </>
      )}
      {tab === 'Questions' && (
        <>
          {!open.length && (
            <div className="panel mb-5">
              No open questions.{' '}
              <button className="link" onClick={() => setTab('Scope')}>
                Review scope
              </button>
            </div>
          )}
          {current.questions.map((q, i) => {
            const answer = (text: string) =>
              commit('Answered: ' + q.prompt, 'Open', text, (r) => respond(r, i, text))
            return (
              <article className="panel mb-4" key={q.item + q.prompt}>
                <span className="badge">
                  {q.answer
                    ? 'Answered'
                    : q.type === 'Conflict'
                      ? 'Potential conflict · High'
                      : q.type}
                </span>
                <h3 className="my-3">{q.prompt}</h3>
                {[q.item, q.related].map(
                  (id) =>
                    id !== undefined && (
                      <blockquote key={id}>{current.items[id].source}</blockquote>
                    ),
                )}
                {q.answer ? (
                  <div className="mt-4">{q.answer}</div>
                ) : q.followUp ? (
                  <div className="flex gap-2 mt-4">
                    {['Yes', 'No'].map((t) => (
                      <button key={t} className="btn small" onClick={() => answer(t)}>
                        {t}
                      </button>
                    ))}
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const text = String(new FormData(e.currentTarget).get('answer')).trim()
                      if (text) answer(text)
                    }}
                  >
                    <textarea
                      aria-label={q.prompt}
                      name="answer"
                      required
                      maxLength={1000}
                      placeholder="Enter your answer"
                    />
                    <button className="btn small primary mt-3">Save answer</button>
                  </form>
                )}
              </article>
            )
          })}
        </>
      )}
      {tab === 'Acceptance' && (
        <>
          {!current.items.some((i) => i.criterion) && (
            <div className="panel">
              Confirm a requirement in{' '}
              <button className="link" onClick={() => setTab('Scope')}>
                Scope
              </button>{' '}
              to draft acceptance criteria.
            </div>
          )}
          {current.items.map(
            (item, id) =>
              item.criterion && (
                <Criterion key={id + item.criterion.text} {...{ item, id, commit }} />
              ),
          )}
        </>
      )}
      {tab === 'History' &&
        p.history
          .map((v, i) => (
            <article className="panel mb-4" key={i}>
              <button
                className="link mb-3"
                onClick={() => {
                  setVersion(i)
                  setTab('Brief')
                  window.scrollTo(0, 0)
                }}
              >
                View brief v{i + 1}
              </button>
              <h3>{v.change}</h3>
              <p>
                {v.actor} · {new Date(v.time).toLocaleString()}
              </p>
              {v.before && <p>Before · {v.before}</p>}
              <p>After · {v.after}</p>
            </article>
          ))
          .reverse()}
      {tab === 'Brief' && (
        <>
          <div className="no-print flex flex-wrap items-center gap-3 mb-6">
            <select
              aria-label="Brief version"
              value={version}
              onChange={(e) => setVersion(Number(e.target.value))}
            >
              {p.history.map((_, i) => (
                <option key={i} value={i}>
                  Version {i + 1}
                </option>
              ))}
            </select>
            <button className="btn small" onClick={() => window.print()}>
              <Printer size={16} />
              Print / Save PDF
            </button>
            <button
              className="btn small"
              onClick={async () => {
                try {
                  setDownloadError(false)
                  await (await import('./document')).download(p, version)
                } catch {
                  setDownloadError(true)
                }
              }}
            >
              <Download size={16} />
              Download DOCX
            </button>
            {downloadError && (
              <p role="alert">Could not create the document. Try again or use Print.</p>
            )}
          </div>
          <article className="panel brief">
            <h2>
              {p.name} · Project brief v{version + 1}
            </h2>
            {brief(p, version).map(([title, lines]) => (
              <section key={title}>
                <h3 className="mt-7">{title}</h3>
                {lines.map((line, i) => (
                  <p key={i} className="whitespace-pre-wrap">
                    {line}
                  </p>
                ))}
              </section>
            ))}
          </article>
        </>
      )}
    </div>
  )
}

type ItemProps = { item: Item; id: number; commit: Commit }

function ScopeItem({
  item,
  id,
  commit,
  blocked,
  questions,
}: ItemProps & { blocked: boolean; questions: () => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  const change = (status: Item['status']) => {
    const next = editing ? text.trim() : item.text
    commit(
      'Updated requirement ' + (id + 1),
      item.status + ' · ' + item.text,
      status + ' · ' + next,
      (r) => {
        const row = r.items[id]
        row.text = next
        row.status = status
        row.criterion =
          status === 'Confirmed' ? { text: defaultCriterion(row), status: 'Proposed' } : undefined
      },
    )
    setEditing(false)
  }
  return (
    <article className="panel mb-4">
      <div className="flex flex-wrap items-center gap-3 muted text-sm">
        <span className="badge">{item.status}</span>
        {item.category} ·{' '}
        {item.source
          ? 'Client statement'
          : item.status === 'Unmentioned'
            ? 'Suggestion'
            : 'From suggestion'}
      </div>
      {editing ? (
        <textarea
          aria-label="Requirement"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <p className="whitespace-pre-wrap">{item.text}</p>
      )}
      {item.source && (
        <details>
          <summary>Source text</summary>
          <blockquote>{item.source}</blockquote>
        </details>
      )}
      <div className="flex flex-wrap gap-4 mt-4 items-center">
        {blocked ? (
          <button className="link" onClick={questions}>
            Answer questions first →
          </button>
        ) : (
          <>
            {editing ? (
              <>
                <button
                  className="btn small"
                  disabled={!text.trim()}
                  onClick={() => change('Needs review')}
                >
                  Save for review
                </button>
                <button
                  className="link"
                  onClick={() => {
                    setText(item.text)
                    setEditing(false)
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                {item.status !== 'Confirmed' && (
                  <button className="btn small" onClick={() => change('Confirmed')}>
                    <Check size={16} />
                    {item.status === 'Excluded' ? 'Include and confirm' : 'Confirm'}
                  </button>
                )}
                <button className="link" onClick={() => setEditing(true)}>
                  Edit
                </button>
                {item.status !== 'Excluded' && (
                  <button className="link" onClick={() => change('Excluded')}>
                    Exclude
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
      {item.criterion && (
        <small className="block muted mt-3">
          Editing or excluding reopens approval. Previous decisions remain in History.
        </small>
      )}
    </article>
  )
}

function Criterion({ item, id, commit }: ItemProps) {
  const c = item.criterion!
  const [text, setText] = useState(c.text)
  const changed = text.trim() !== c.text
  function decide(status: typeof c.status) {
    commit(
      'Criterion ' + (id + 1),
      c.status + ' · ' + c.text,
      status + ' · ' + text.trim(),
      (r) => {
        r.items[id].criterion = { text: text.trim(), status }
      },
    )
  }
  return (
    <article className="panel mb-4">
      <span className="badge">{c.status}</span>
      <p>{item.text}</p>
      <label className="block mt-4">
        Acceptance criterion
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="flex gap-3 mt-4">
        {changed ? (
          <button className="btn small" disabled={!text.trim()} onClick={() => decide('Proposed')}>
            Propose revision
          </button>
        ) : c.status === 'Proposed' ? (
          <>
            <button className="btn primary small" onClick={() => decide('Approved')}>
              Approve
            </button>
            <button className="btn small" onClick={() => decide('Rejected')}>
              Reject
            </button>
          </>
        ) : (
          <span className="muted">Edit the wording to propose a revision.</span>
        )}
      </div>
    </article>
  )
}
