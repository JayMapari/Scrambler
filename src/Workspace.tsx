import { useEffect, useRef, useState } from 'react'
import { draftError, requestCriterion, SignInRequired } from './analysis'
import type { Access, Action, Decision } from './projects'
import { ScopeTools } from './ScopeTools'
import { filterRequirements } from './filterRequirements'
import {
  AlertTriangle, ArrowLeft, Check, Download, FileText, History, ListChecks, MessagesSquare,
  Printer, ScanText, Undo2,
} from './icons'
import { QuestionDetails, Risks } from './Risks'
import {
  brief,
  compareVersions,
  criterionDecision,
  hasOpenQuestion,
  historyStatus,
  isSecurityRisk,
  isYesNoQuestion,
  respond,
  splitClarifiedText,
  summarizeSource,
  type Project,
  type Item,
  type Question,
  type Status,
} from './model'

const tabs = ['Scope', 'Risks', 'Questions', 'Acceptance', 'History', 'Brief'] as const
type Tab = (typeof tabs)[number]
const tabIcons = {
  Scope: ScanText, Risks: AlertTriangle, Questions: MessagesSquare,
  Acceptance: ListChecks, History, Brief: FileText,
}
type Commit = (action: Decision) => Promise<boolean>

function localDecision(project: Project, action: Decision, proposal?: string) {
  const current = project.history.at(-1)!
  if (action.kind === 'undo') {
    const previous = project.history.at(-2)!
    return {
      items: previous.items, questions: previous.questions,
      change: 'Undo: ' + current.change, before: current.after, after: current.before,
    }
  }
  const { kind, index, text } = action
  const draft = structuredClone(current)
  if (kind === 'answer') {
    const question = draft.questions[index]
    respond(draft, index, text)
    return { ...draft, change: 'Answered: ' + question.prompt, before: 'Open', after: text }
  }
  const item = draft.items[index]
  if (kind === 'propose' || kind === 'approve' || kind === 'reject') {
    const criterion = item.criterion!
    const before = criterion.status + ' · ' + criterion.text
    criterion.status = ({ propose: 'Proposed', approve: 'Approved', reject: 'Rejected' } as const)[
      kind
    ]
    if (kind === 'propose') criterion.text = text
    const after = criterion.status + ' · ' + criterion.text
    return { ...draft, change: 'Criterion ' + (index + 1), before, after }
  }
  const before = item.status + ' · ' + item.text
  delete item.criterion
  if (kind === 'edit') {
    item.text = text
    if (!['Unmentioned', 'Assumed'].includes(item.status)) item.status = 'Needs review'
  } else if (kind === 'confirm') {
    if (!proposal) throw new Error('Missing criterion draft')
    item.status = 'Confirmed'
    item.criterion = { text: proposal, status: 'Proposed' }
  } else {
    item.status = 'Excluded'
  }
  const after = item.status + ' · ' + item.text
  return { ...draft, change: 'Updated requirement ' + (index + 1), before, after }
}

export function Workspace({
  project: p,
  save,
  submit,
  token,
  requiresLogin,
  disconnect,
  access,
  archivedBrief,
  versions,
}: { project: Project; token?: string; requiresLogin?: boolean; access?: Access; disconnect?: () => void;
     archivedBrief?: (version: number) => Promise<boolean>; versions?: Project[] } & (
  | { save: (project: Project) => void; submit?: never }
  | { save?: never; submit: (action: Action) => Promise<boolean> }
)) {
  const latest = p.history.length - 1
  const can = (kind: Action['kind']) => !submit || !!access?.actions.includes(kind)
  const [view, setView] = useState<{ tab: Tab; target?: string }>({ tab: 'Scope' })
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<Status | 'All'>('All')
  const { tab } = view
  function setTab(tab: Tab, target?: string) {
    if (tab === 'Scope' && target) {
      setQuery('')
      setStatus('All')
    }
    setView({ tab, target })
  }
  useEffect(() => {
    if (!view.target) return
    const card = document.getElementById(view.target)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [view])
  const [version, setVersion] = useState(latest)
  const [compareFrom, setCompareFrom] = useState<number | ''>('')
  const returnFocus = useRef('')
  useEffect(() => {
    // Saving can remove the initiating control. Restore its card only when the
    // browser lost focus, never when the user moved on during a slow request.
    if (returnFocus.current && document.activeElement === document.body)
      document.getElementById(returnFocus.current)?.focus()
    returnFocus.current = ''
  }, [latest, version])
  const [downloadError, setDownloadError] = useState(false)
  const current = p.history[latest]
  const matches = tab === 'Scope' ? filterRequirements(current, status, query) : []
  const canUndo = latest > 0 && !current.change.startsWith('Undo: ') &&
    (tab !== 'Brief' || version === latest) &&
    (!submit || current.actor === access?.subject)
  const demo = p.id === 'example'
  const open = current.questions.filter((q) => !q.answer)
  const conflicts = open.filter((q) => q.type === 'Conflict')
  const approvals = current.items.filter((i) => i.criterion?.status === 'Proposed')
  const dashboard = [
    {
      label: 'Open questions',
      icon: MessagesSquare,
      count: open.length,
      tab: 'Questions',
      target: 'question-' + current.questions.indexOf(open[0]),
    },
    {
      label: 'Potential conflicts',
      icon: AlertTriangle,
      count: conflicts.length,
      tab: 'Questions',
      target: 'question-' + current.questions.indexOf(conflicts[0]),
    },
    {
      label: 'Pending approvals',
      icon: ListChecks,
      count: approvals.length,
      tab: 'Acceptance',
      target: 'criterion-' + current.items.indexOf(approvals[0]),
    },
  ] as const
  const saving = useRef(false)
  const [pending, setPending] = useState('')
  const [problem, setProblem] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const commit: Commit = async (action) => {
    if (saving.current || (action.kind === 'undo' && (!can('undo') || !canUndo))) return false
    const origin = document.activeElement?.closest('article')?.id
    saving.current = true
    setProblem('')
    const confirming = action.kind === 'confirm'
    setPending(confirming ? 'Drafting a criterion with Gemini…' : 'Saving decision…')
    try {
      if (submit) {
        if (!(await submit({ ...action, version: latest + 1 }))) return false
      } else {
        let proposal: string | undefined
        if (confirming) {
          if (requiresLogin) {
            setProblem('Sign in to draft a criterion. Nothing was saved.')
            return false
          }
          const route = location.hash
          const controller = new AbortController()
          active.current = controller
          try {
            proposal = await requestCriterion(current.items[action.index].text,
              AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]), token)
            if (controller.signal.aborted || location.hash !== route) return false
          } catch (error) {
            if (controller.signal.aborted) return false
            if (token && error instanceof SignInRequired) disconnect?.()
            else setProblem(draftError(error) + ' Nothing was saved.')
            return false
          }
        }
        const draft = localDecision(p, action, proposal)
        save({
          ...p,
          history: [...p.history, { ...draft, actor: current.actor, time: new Date().toISOString() }],
        })
      }
      returnFocus.current = origin ?? ''
      setVersion(latest + 1)
      return true
    } finally {
      active.current = null
      saving.current = false
      setPending('')
    }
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
        <div className="flex flex-wrap items-center justify-between gap-2 mt-2 mb-7">
          <p className="muted">
            {demo
              ? 'Interactive example · Changes last until reload'
              : current.actor + (submit ? ' · Saved on server' : ' · Saved locally')}{' '}
            · Version {latest + 1}
            {!demo && !submit && versions && versions.length > 1 && (
              <>
                {' · '}
                <a
                  className="link"
                  href={'#projects/' + p.id}
                >
                  All {versions.length} versions
                </a>
              </>
            )}
          </p>
          {can('undo') && (
            <button className="btn small" disabled={!canUndo || !!pending}
              title={canUndo ? current.change : 'No change available to undo'}
              onClick={() => commit({ kind: 'undo' })}>
              <Undo2 size={16} aria-hidden="true" /> Undo last change
            </button>
          )}
        </div>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {dashboard.map(({label, count}) => label + ' ' + count).join('. ')}
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-4 stats">
          {dashboard.map(({ label, count, tab, target, icon: Icon }) => (
            <button
              key={label}
              className="panel text-left"
              onClick={() => setTab(tab, count ? target : undefined)}
            >
              <span className="stat-icon"><Icon size={21} aria-hidden="true" /></span>
              <span><strong key={count}>{count}</strong> {label}</span>
            </button>
          ))}
        </div>
        <nav aria-label="Project" className="tabs">
          {tabs.map((t) => {
            const Icon = tabIcons[t]
            return (
              <button aria-pressed={t === tab} key={t} onClick={() => setTab(t)}>
                <Icon aria-hidden="true" size={16} /> {t}
              </button>
            )
          })}
        </nav>
      </div>
      <div role="status" className="no-print">
        {pending || (current.change.startsWith('Undo: ') &&
          <p className="muted mb-4">Last change undone. Earlier versions are available in History.</p>)}
      </div>
      {problem && <p role="alert" className="panel no-print mb-4">{problem}</p>}
      <fieldset key={tab} className="min-w-0 no-print" disabled={!!pending}>
        {tab === 'Scope' && (
          <>
            {can('confirm') && <p className="muted mb-4">
              Confirming sends the current requirement and its clarifications to Google Gemini
              for a proposed criterion. Approval is a separate decision.
              {requiresLogin && <> <a className="link" href="#account">Sign in to confirm</a></>}
            </p>}
            <ScopeTools review={current} source={p.source} query={query} status={status}
              count={matches.length} onQuery={setQuery} onStatus={setStatus}
              onJump={(id) => setTab('Scope', 'scope-' + id)} />
            {['Requested', 'Excluded', 'Unmentioned', 'Assumed'].map((group) => {
              const rows = matches
                .filter(
                  ({ item }) =>
                    (['Excluded', 'Unmentioned', 'Assumed'].includes(item.status)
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
                      {...{ item, id, commit, can }}
                      questionsList={current.questions}
                      blocked={hasOpenQuestion(current, id)}
                      questions={() => {
                        const index = current.questions.findIndex(
                          (q) => !q.answer && (q.item === id || q.related === id),
                        )
                        setTab('Questions', 'question-' + index)
                      }}
                    />
                  ))}
                </section>
              )
            })}
          </>
        )}
        {tab === 'Risks' && (
          <Risks
            review={current}
            answer={(index) => setTab('Questions', 'question-' + index)}
            reviewScope={(id) => setTab('Scope', 'scope-' + id)}
          />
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
              const answer = (text: string) => commit({ kind: 'answer', index: i, text })
              return (
                <article
                  className="panel mb-4"
                  key={q.item + '-' + q.prompt + '-' + (q.related ?? '')}
                  id={'question-' + i}
                  tabIndex={-1}
                  aria-label={q.prompt}
                  aria-describedby={'evidence-' + i}
                >
                  <QuestionDetails review={current} question={q} evidenceId={'evidence-' + i} />
                  {q.answer ? (
                    <div className="answer mt-4">{q.answer}</div>
                  ) : !can('answer') ? null : isYesNoQuestion(q) ? (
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
                        aria-describedby={'evidence-' + i}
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
                  <Criterion
                    key={id + item.criterion.text}
                    {...{ item, id, commit, can }}
                    decision={criterionDecision(p, id)}
                    questionsList={current.questions}
                  />
                ),
            )}
          </>
        )}
      </fieldset>
      {tab === 'History' && (
        <>
          {p.history
            .map((v, i) => {
              const afterText = i === 0 ? summarizeSource(v.after).join('\n') : v.after
              const changedItems = i > 0 && /^(Undo: )?Answered:/.test(v.change)
                ? v.items
                    .map((item, id) => ({ item, id, prior: p.history[i - 1].items[id] }))
                    .filter(({ item, prior }) => prior && prior.text !== item.text)
                : []
              return (
                <article className="panel history-entry mb-4" key={i}>
                  <header className="history-head">
                    <div className="history-title">
                      <div className="history-heading">
                        <span className="badge history-version">v{i + 1}</span>
                        <span className="badge history-status" data-state={historyStatus(v, i)}>
                          {historyStatus(v, i)}
                        </span>
                        <h3>{v.change}</h3>
                      </div>
                      <p className="history-meta muted">
                        {v.actor} · {new Date(v.time).toLocaleString()}
                      </p>
                    </div>
                    <button
                      className="btn small history-view"
                      onClick={() => {
                        setVersion(i)
                        setTab('Brief')
                        window.scrollTo(0, 0)
                      }}
                    >
                      View brief v{i + 1}
                    </button>
                  </header>
                  <div className="history-changes">
                    {v.before && (
                      <div className="history-box is-before">
                        <LabeledText
                          label="Before · "
                          text={v.before}
                          questions={i > 0 ? p.history[i - 1].questions : v.questions}
                        />
                      </div>
                    )}
                    <div className="history-box is-after">
                      <LabeledText label="After · " text={afterText} questions={v.questions} />
                    </div>
                  </div>
                  {changedItems.length > 0 && (
                    <div className="history-requirements">
                      {changedItems.map(({ item, id, prior }) => (
                        <section className="history-req" key={id}>
                          <h4>Requirement {id + 1}</h4>
                          <div className="history-changes">
                            <div className="history-box is-before">
                              <LabeledText
                                label="Before · "
                                text={prior.text}
                                questions={p.history[i - 1].questions}
                              />
                            </div>
                            <div className="history-box is-after">
                              <LabeledText label="After · " text={item.text} questions={v.questions} />
                            </div>
                          </div>
                        </section>
                      ))}
                    </div>
                  )}
                </article>
              )
            })
            .reverse()}
          {versions && versions.length > 1 && (
            <section className="history-versions mt-7" aria-labelledby="history-versions-title">
              <h3 id="history-versions-title" className="mb-3">
                All saved versions of {p.name} · {versions.length}
              </h3>
              <p className="muted text-sm mb-4">
                Each saved version keeps its own full revision history and brief.
              </p>
              {versions.map((saved, index) => {
                const versionNumber = versions.length - index
                const isCurrent = saved.id === p.id
                const latestEntry = saved.history.at(-1)!
                const updateCount = saved.history.length
                return (
                  <article className="panel history-entry mb-4" key={saved.id}>
                    <header className="history-head">
                      <div className="history-title">
                        <div className="history-heading">
                          <span className="badge history-version">Version {versionNumber}</span>
                          {isCurrent && (
                            <span className="badge history-status" data-state="Confirmed">
                              Current
                            </span>
                          )}
                          <h3>
                            {updateCount} {updateCount === 1 ? 'update' : 'updates'} · {latestEntry.change}
                          </h3>
                        </div>
                        <p className="history-meta muted">
                          {latestEntry.actor} · {new Date(latestEntry.time).toLocaleString()} ·{' '}
                          {summarizeSource(saved.source).join(', ')}
                        </p>
                      </div>
                      {!isCurrent && (
                        <a className="btn small history-view" href={'#project/' + saved.id}>
                          Open version
                        </a>
                      )}
                    </header>
                    {!isCurrent && (
                      <details className="history-version-details">
                        <summary>
                          Show {updateCount} {updateCount === 1 ? 'update' : 'updates'}
                        </summary>
                        <div className="history-version-list">
                          {saved.history
                            .map((entry, revIndex) => {
                              const entryAfter =
                                revIndex === 0 ? summarizeSource(entry.after).join('\n') : entry.after
                              return (
                                <div className="history-subentry" key={revIndex}>
                                  <div className="history-heading">
                                    <span className="badge history-version">v{revIndex + 1}</span>
                                    <span
                                      className="badge history-status"
                                      data-state={historyStatus(entry, revIndex)}
                                    >
                                      {historyStatus(entry, revIndex)}
                                    </span>
                                    <h4>{entry.change}</h4>
                                  </div>
                                  <p className="history-meta muted mb-2">
                                    {entry.actor} · {new Date(entry.time).toLocaleString()}
                                  </p>
                                  <div className="history-changes">
                                    {entry.before && (
                                      <div className="history-box is-before">
                                        <LabeledText
                                          label="Before · "
                                          text={entry.before}
                                          questions={
                                            revIndex > 0
                                              ? saved.history[revIndex - 1].questions
                                              : entry.questions
                                          }
                                        />
                                      </div>
                                    )}
                                    <div className="history-box is-after">
                                      <LabeledText
                                        label="After · "
                                        text={entryAfter}
                                        questions={entry.questions}
                                      />
                                    </div>
                                  </div>
                                </div>
                              )
                            })
                            .reverse()}
                        </div>
                      </details>
                    )}
                  </article>
                )
              })}
            </section>
          )}
        </>
      )}
      {tab === 'Brief' && (
        <>
          <div className="no-print flex flex-wrap items-center gap-3 mb-6">
            <select
              aria-label="Brief version"
              value={version}
              onChange={(e) => {
                const next = Number(e.target.value)
                setVersion(next)
                if (compareFrom !== '' && compareFrom >= next) setCompareFrom('')
              }}
            >
              {p.history.map((_, i) => (
                <option key={i} value={i}>
                  Version {i + 1}
                </option>
              ))}
            </select>
            {version > 0 && (
              <select
                aria-label="Compare with version"
                value={compareFrom}
                onChange={(e) => setCompareFrom(e.target.value === '' ? '' : Number(e.target.value))}
              >
                <option value="">Compare with…</option>
                {p.history.slice(0, version).map((_, i) => (
                  <option key={i} value={i}>
                    Compare v{i + 1} → v{version + 1}
                  </option>
                ))}
              </select>
            )}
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
            {access?.archiveEnabled && archivedBrief && (
              <button className="btn small" disabled={!!pending} onClick={async () => {
                setPending('Retrieving brief…')
                try { await archivedBrief(version + 1) } finally { setPending('') }
              }}>
                {access.actions.includes('archive') ? 'Archive and download DOCX' : 'Download archived DOCX'}
              </button>
            )}
            {downloadError && (
              <p role="alert">Could not create the document. Try again or use Print.</p>
            )}
          </div>
          {compareFrom !== '' && compareFrom < version && (
            <section className="panel no-print mb-6 version-diff" aria-label={`Changes from v${compareFrom + 1} to v${version + 1}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3>Changes · v{compareFrom + 1} → v{version + 1}</h3>
                <button type="button" className="link" onClick={() => setCompareFrom('')}>
                  Close comparison
                </button>
              </div>
              <p className="muted text-sm mb-3">
                v{version + 1} updated by {p.history[version].actor} · {new Date(p.history[version].time).toLocaleString()}
              </p>
              {compareVersions(p, compareFrom, version).length === 0 ? (
                <p className="muted">No content differences between v{compareFrom + 1} and v{version + 1}.</p>
              ) : (
                <div className="history-changes">
                  {compareVersions(p, compareFrom, version).map((entry, idx) => (
                    <section className="history-req" key={idx}>
                      <h4>{entry.kind} · {entry.label}</h4>
                      {entry.before && (
                        <div className="history-box is-before">
                          <p className="history-label">Before · </p>
                          <p className="whitespace-pre-wrap">{entry.before}</p>
                        </div>
                      )}
                      {entry.after && (
                        <div className="history-box is-after">
                          <p className="history-label">After · </p>
                          <p className="whitespace-pre-wrap">{entry.after}</p>
                        </div>
                      )}
                    </section>
                  ))}
                </div>
              )}
            </section>
          )}
          <article className="panel brief">
            <h2>
              {p.name} · Project brief v{version + 1}
            </h2>
            <p className="muted text-sm mt-2">
              {p.history[version].actor} · {new Date(p.history[version].time).toLocaleString()} ·
              Assumptions, unmentioned suggestions and proposed criteria remain separate from confirmed scope.
            </p>
            {brief(p, version).map(([title, lines]) => (
              <section key={title}>
                <h3 className="mt-7">{title}</h3>
                {lines.map((line, i) => (
                  <div className="structured-item" key={i}>
                    <StructuredText text={line} questions={p.history[version].questions} />
                  </div>
                ))}
              </section>
            ))}
          </article>
        </>
      )}
    </div>
  )
}

type ItemProps = {
  item: Item
  id: number
  commit: Commit
  can: (kind: Action['kind']) => boolean
  questionsList: Question[]
}

function StructuredText({ text, questions = [] }: { text: string; questions?: Question[] }) {
  const segments = splitClarifiedText(text, questions)
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'qa' ? (
          <div className="qa-entry" key={index}>
            <p className="qa-question whitespace-pre-wrap">{segment.question}</p>
            <p className="qa-answer whitespace-pre-wrap">{segment.answer}</p>
          </div>
        ) : (
          <p className="whitespace-pre-wrap" key={index}>{segment.text}</p>
        ),
      )}
    </>
  )
}

function LabeledText({ label, text, questions = [] }: { label: string; text: string; questions?: Question[] }) {
  const segments = splitClarifiedText(text, questions)
  if (segments.length === 1 && segments[0].kind === 'text') {
    return <p className="whitespace-pre-wrap">{label}{segments[0].text}</p>
  }
  return (
    <div className="history-diff">
      <p className="history-label">{label}</p>
      <StructuredText text={text} questions={questions} />
    </div>
  )
}

function ScopeItem({
  item,
  id,
  commit,
  can,
  questionsList,
  blocked,
  questions,
}: ItemProps & { blocked: boolean; questions: () => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  useEffect(() => {
    if (!editing) setText(item.text)
  }, [editing, item.text])
  const excluded = item.status === 'Excluded'
  const linkedQuestions = questionsList.filter((q) => q.item === id || q.related === id)
  const security = isSecurityRisk(item, linkedQuestions)
  return (
    <article className="panel mb-4" id={'scope-' + id} tabIndex={-1} aria-label={item.text}>
      <div className="flex flex-wrap items-center gap-3 muted text-sm">
        <span className="badge" data-state={item.status}>{item.status}</span>
        {security.length > 0 && (
          <span className="badge" data-state="Security" title={security.join(' · ')}>
            Security risk
          </span>
        )}
        {item.category} ·{' '}
        {item.source
          ? 'Client statement'
          : item.status === 'Assumed'
            ? 'AI inference'
            : item.status === 'Unmentioned'
              ? 'Suggestion'
              : 'From suggestion'}
      </div>
      {editing ? (
        <textarea
          aria-label="Requirement"
          maxLength={16000}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <StructuredText text={item.text} questions={questionsList} />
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
                  disabled={!text.trim() || text.trim() === item.text.trim()}
                  onClick={async () => {
                    if (await commit({ kind: 'edit', index: id, text: text.trim() }))
                      setEditing(false)
                  }}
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
                {can('confirm') && item.status !== 'Confirmed' && !excluded && (
                  <button
                    className="btn small"
                    onClick={() => commit({ kind: 'confirm', index: id })}
                  >
                    <Check size={16} />
                    {['Unmentioned', 'Assumed'].includes(item.status)
                      ? 'Include and confirm'
                      : 'Confirm'}
                  </button>
                )}
                {can('edit') && <button className="link" onClick={() => {
                  setText(item.text)
                  setEditing(true)
                }}>
                  {excluded ? 'Rewrite for review' : 'Edit'}
                </button>}
                {can('exclude') && !excluded && (
                  <button className="link" onClick={() => commit({ kind: 'exclude', index: id })}>
                    Exclude
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
      {can('edit') && excluded && (
        <small className="block muted mt-3">
          To reopen this exclusion, describe what to include and save it for review.
        </small>
      )}
      {can('edit') && item.criterion && (
        <small className="block muted mt-3">
          Editing or excluding reopens approval. Previous decisions remain in History.
        </small>
      )}
    </article>
  )
}

function Criterion({ item, id, commit, can, questionsList, decision }: ItemProps & {
  decision?: { status: string; actor: string; time: string }
}) {
  const c = item.criterion!
  const [text, setText] = useState(c.text)
  const changed = text.trim() !== c.text
  return (
    <article className="panel mb-4" id={'criterion-' + id} tabIndex={-1} aria-label={item.text}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="badge" data-state={c.status}>{c.status}</span>
        {decision && (
          <span className="muted text-sm">
            {decision.status} by {decision.actor} · {new Date(decision.time).toLocaleString()}
          </span>
        )}
      </div>
      <StructuredText text={item.text} questions={questionsList} />
      <label className="block mt-4">
        Acceptance criterion
        <textarea
          rows={3}
          readOnly={!can('propose')}
          maxLength={16000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-3 mt-4">
        {changed ? (
          <button
            className="btn small"
            disabled={!text.trim()}
            onClick={() => commit({ kind: 'propose', index: id, text: text.trim() })}
          >
            Propose revision
          </button>
        ) : c.status === 'Proposed' && can('approve') ? (
          <>
            <button
              className="btn primary small"
              onClick={() => commit({ kind: 'approve', index: id })}
            >
              Approve
            </button>
            <button className="btn small" onClick={() => commit({ kind: 'reject', index: id })}>
              Reject
            </button>
          </>
        ) : (
          can('propose') && <span className="muted">Edit the wording to propose a revision.</span>
        )}
      </div>
    </article>
  )
}
