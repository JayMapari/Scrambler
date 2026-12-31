import { useEffect, useRef, useState } from 'react'
import { draftError, requestCriterion, requestFollowUp, requestRevision, SignInRequired } from './analysis'
import { Chat, emptyChat } from './Chat'
import { VersionComparison } from './VersionComparison'
import type { Access, Action, Decision, WorkspacePage } from './projects'
import { ScopeTools } from './ScopeTools'
import { filterRequirements } from './filterRequirements'
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, Download, FileText, History, ListChecks, MessagesSquare,
  Plus, Printer, ScanText, Undo2,
} from './icons'
import { QuestionDetails, Risks } from './Risks'
import { buildReport } from './report'
import './brief.css'
import {
  addQuestion,
  canAsk,
  criterionDecision,
  effectiveStatus,
  formatActor,
  hasOpenQuestion,
  historyStatus,
  isSecurityRisk,
  isYesNoQuestion,
  needsClarification,
  projectVersions,
  respond,
  requirementText,
  splitClarifiedText,
  suggestFollowUp,
  summarizeSource,
  versionNumberForIndex,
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

function localDecision(
  project: Project,
  action: Exclude<Decision, { kind: 'revise' }>,
  proposal?: string,
  proposals?: Map<number, string>,
) {
  const current = project.history.at(-1)!
  if (action.kind === 'undo') {
    const previous = project.history.at(-2)!
    return {
      ...previous,
      change: 'Undo: ' + current.change, before: current.after, after: current.before,
    }
  }
  const draft = structuredClone(current)
  const version = project.history.length + 1
  if (action.kind === 'acceptAllAnswers') {
    const waiting = draft.questions.filter(q => q.answer && !q.acceptedBy && !needsClarification(q))
    if (!waiting.length) throw new Error('No pending answers.')
    for (const q of waiting) {
      q.acceptedBy = current.actor
      q.acceptedVersion = version
    }
    const noun = waiting.length === 1 ? 'answer' : 'answers'
    return { ...draft, change: `Accepted ${waiting.length} ${noun}`, before: 'Awaiting review', after: `${waiting.length} ${noun} accepted` }
  }
  if (action.kind === 'confirmAll') {
    const targets = draft.items
      .map((item, id) => ({ item, id }))
      .filter(({ item, id }) => item.status === 'Needs review' && !hasOpenQuestion(draft, id))
    if (!targets.length) throw new Error('No requirements available to confirm.')
    for (const { item, id } of targets) {
      const text = proposals?.get(id)
      if (!text) throw new Error('Missing criterion draft')
      item.status = 'Confirmed'
      item.criterion = { text, status: 'Proposed' }
    }
    const noun = targets.length === 1 ? 'requirement' : 'requirements'
    return { ...draft, change: `Confirmed ${targets.length} ${noun}`, before: 'Needs review', after: `${targets.length} ${noun} confirmed` }
  }
  const { kind, index, text } = action
  if (kind === 'acceptAnswer') {
    const q = draft.questions[index]
    if (!q?.answer || q.acceptedBy || needsClarification(q)) throw new Error('No pending answer.')
    q.acceptedBy = current.actor
    q.acceptedVersion = version
    return { ...draft, change: 'Accepted answer: ' + q.prompt, before: q.answer, after: 'Accepted' }
  }
  if (kind === 'ask' || kind === 'followUp') {
    const parent = kind === 'followUp' ? draft.questions[index] : undefined
    addQuestion(draft, parent?.item ?? index, text, current.actor, version, parent ? index : undefined)
    const change = parent ? 'Follow-up: ' + parent.prompt : 'Question for requirement ' + (index + 1)
    return { ...draft, change, before: 'Open for review', after: text }
  }
  if (kind === 'answer') {
    const question = draft.questions[index]
    respond(draft, index, text, current.actor, version)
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
  page = 'scope',
  serverError = '',
  save,
  submit,
  token,
  userName,
  requiresLogin,
  disconnect,
  access,
  archivedBrief,
  versions,
}: { project: Project; page?: WorkspacePage; serverError?: string; token?: string; userName?: string; requiresLogin?: boolean; access?: Access; disconnect?: () => void;
     archivedBrief?: (version: number) => Promise<boolean>; versions?: Project[] } & (
  | { save: (project: Project) => void; submit?: never }
  | { save?: never; submit: (action: Action) => Promise<boolean> }
)) {
  const latest = p.history.length - 1
  const versionGroups = projectVersions(p.history)
  const currentVersion = versionGroups.at(-1)!
  const hasExtraEdits = p.history.length > versionGroups.length
  const [showAllEdits, setShowAllEdits] = useState(false)
  const majorNum = (rev?: number) => (rev ? versionNumberForIndex(p.history, rev - 1) : rev)
  const actorName = (actor?: string) => formatActor(actor, access?.names, access?.subject, userName)
  const can = (kind: Action['kind']) => {
    if (!submit) return true
    const perm = kind === 'acceptAllAnswers' ? 'acceptAnswer' : kind === 'confirmAll' ? 'confirm' : kind
    return !!access?.actions.includes(perm)
  }
  const [view, setView] = useState<{ tab: Tab; target?: string }>({ tab: page === 'brief' ? 'Brief' : 'Scope' })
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
  const [draft, setDraft] = useState(() => ({ ...emptyChat, name: p.name, step: 2 }))
  const canRevise = can('revise') && !requiresLogin
  const projectPath = submit ? '#account/' + p.id : p.id === 'example' ? '#example' : '#project/' + p.id
  const [handoff, setHandoff] = useState(false)
  const report = tab === 'Brief'
    ? buildReport(p, version, handoff, showAllEdits ? undefined : versionNumberForIndex(p.history, version), actorName)
    : null
  const returnFocus = useRef('')
  useEffect(() => {
    // Saving can remove the initiating control. Restore its card only when the
    // browser lost focus, never when the user moved on during a slow request.
    if (returnFocus.current && document.activeElement === document.body)
      document.getElementById(returnFocus.current)?.focus()
    returnFocus.current = ''
  }, [latest, version])
  const [downloadError, setDownloadError] = useState(false)
  const [exporting, setExporting] = useState('')
  async function exportReport(format: 'PDF' | 'DOCX') {
    if (!report || exporting) return
    setDownloadError(false)
    setExporting(format)
    try {
      const writer = format === 'PDF' ? await import('./pdf') : await import('./document')
      await writer.download(report)
    } catch {
      setDownloadError(true)
    } finally {
      setExporting('')
    }
  }
  const current = p.history[latest]
  async function suggest(question: Question, signal: AbortSignal) {
    const ids = [question.item]
    if (question.related !== undefined) ids.push(question.related)
    const conversation = current.questions.filter(q =>
      ids.includes(q.item) || (q.related !== undefined && ids.includes(q.related)))
    const source = JSON.stringify({
      requirements: ids.map(id => requirementText(current.items[id], current.questions)),
      conversation: conversation.map(q => ({ prompt: q.prompt, answer: q.answer, accepted: !!q.acceptedBy })),
      selected: { prompt: question.prompt, answer: question.answer },
    })
    try {
      const text = await requestFollowUp(source, AbortSignal.any([signal, AbortSignal.timeout(60000)]), token)
      return conversation.some(q => q.prompt.trim().toLowerCase() === text.toLowerCase()) ? '' : text
    } catch (error) {
      if (!signal.aborted && token && error instanceof SignInRequired) disconnect?.()
      throw error
    }
  }
  const matches = tab === 'Scope' ? filterRequirements(current, status, query) : []
  const canUndo = latest > 0 && !current.change.startsWith('Undo: ') &&
    (tab !== 'Brief' || version === latest) &&
    (!submit || current.actor === access?.subject)
  const demo = p.id === 'example'
  const open = current.questions.filter((q) => !q.answer)
  const flagged = current.questions.filter(needsClarification)
  const pendingAnswers = current.questions.filter(q => q.answer && !q.acceptedBy && !needsClarification(q))
  const confirmableItems = current.items
    .map((item, id) => ({ item, id }))
    .filter(({ item, id }) => item.status === 'Needs review' && !hasOpenQuestion(current, id))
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
    if (saving.current || !can(action.kind) || (action.kind === 'undo' && !canUndo)) return false
    const origin = document.activeElement?.closest('article')?.id
    saving.current = true
    setProblem('')
    const confirming = action.kind === 'confirm'
    const confirmingAll = action.kind === 'confirmAll'
    setPending(action.kind === 'revise' ? 'Checking requirements and previous answers…' :
      confirming ? 'Drafting a criterion with Gemini…' :
      confirmingAll ? `Drafting criteria for ${confirmableItems.length} ${confirmableItems.length === 1 ? 'requirement' : 'requirements'} with Gemini…` :
      action.kind === 'acceptAllAnswers' ? 'Confirming all answers…' : 'Saving decision…')
    try {
      if (submit) {
        if (!(await submit({ ...action, version: latest + 1 }))) return false
      } else if (action.kind === 'revise') {
        const controller = new AbortController()
        const route = location.hash
        active.current = controller
        try {
          const draft = await requestRevision(current, latest + 1, action.text ?? '',
            AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]), token, action.mode ?? 'both')
          if (controller.signal.aborted || location.hash !== route) return false
          save({ ...p, history: [...p.history, draft] })
        } catch (error) {
          if (controller.signal.aborted) return false
          if (token && error instanceof SignInRequired) disconnect?.()
          else setProblem(draftError(error) + ' No version was created.')
          return false
        }
      } else {
        let proposal: string | undefined
        let proposals: Map<number, string> | undefined
        if (confirming || confirmingAll) {
          if (requiresLogin) {
            setProblem('Sign in to draft a criterion. Nothing was saved.')
            return false
          }
          const route = location.hash
          const controller = new AbortController()
          active.current = controller
          try {
            if (confirming) {
              proposal = await requestCriterion(current.items[action.index].text,
                AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]), token)
            } else {
              if (!confirmableItems.length) return false
              proposals = new Map<number, string>()
              const queue = [...confirmableItems]
              const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
                while (queue.length && !controller.signal.aborted) {
                  const next = queue.shift()!
                  const text = await requestCriterion(next.item.text,
                    AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]), token)
                  proposals!.set(next.id, text)
                }
              })
              await Promise.all(workers)
            }
            if (controller.signal.aborted || location.hash !== route) return false
          } catch (error) {
            if (controller.signal.aborted) return false
            if (token && error instanceof SignInRequired) disconnect?.()
            else setProblem(draftError(error) + ' Nothing was saved.')
            return false
          }
        }
        const draft = localDecision(p, action, proposal, proposals)
        save({
          ...p,
          history: [...p.history, { ...draft, actor: current.actor, time: new Date().toISOString() }],
        })
      }
      returnFocus.current = origin ?? ''
      setVersion(latest + 1)
      if (action.kind === 'revise' && location.hash === projectPath + '/new-version') {
        location.replace(projectPath)
      }
      if (action.kind === 'ask' || action.kind === 'followUp') {
        setTab('Questions', 'question-' + current.questions.length)
      }
      return true
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this decision.')
      return false
    } finally {
      active.current = null
      saving.current = false
      setPending('')
    }
  }
  if (page === 'compare') return <VersionComparison project={p} back={projectPath} formatName={actorName} />
  if (page === 'new-version') {
    if (!canRevise) return <p className="panel">You need permission to create a version.{' '}
      <a className="link" href={projectPath}>Back to project</a></p>
    return <Chat draft={draft} update={setDraft} busy={!!pending} error={problem || serverError}
      server={!!submit} token={token} disconnect={disconnect}
      revision={{ version: currentVersion.number, answers: current.questions.filter(q => q.answer).length, back: projectPath + '/brief' }}
      submit={(source, mode) => {
        const text = (source ?? draft.source).trim()
        void commit({ kind: 'revise', text: text || undefined, mode })
      }} />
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
              : actorName(current.actor) + (submit ? ' · Saved on server' : ' · Saved locally')}{' '}
            · Version {currentVersion.number}
            {currentVersion.actionsCount > 0 && ` · ${currentVersion.actionsCount} ${currentVersion.actionsCount === 1 ? 'edit' : 'edits'}`}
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
          {latest > 0 && <a className="btn small" href={projectPath + '/compare'}>
            <History size={16} /> Compare versions
          </a>}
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
            {current.change === 'Requirements reviewed' &&
              <div className="panel mb-5">
                <strong>Version {currentVersion.number} created</strong>
                <p className="muted my-2">{current.after}</p>
                <button className="link" onClick={() => setTab('Questions',
                  open.length ? 'question-' + current.questions.findIndex(q => !q.answer) : undefined)}>
                  Review questions and answers
                </button>
              </div>}
            {can('confirm') && (
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <p className="muted flex-1 min-w-0">
                  Confirming sends the current requirement and its clarifications to Google Gemini
                  for a proposed criterion. Approval is a separate decision.
                  {requiresLogin && <> <a className="link" href="#account">Sign in to confirm</a></>}
                </p>
                {confirmableItems.length > 0 && (
                  <button
                    type="button"
                    className="btn small primary shrink-0"
                    onClick={() => commit({ kind: 'confirmAll' })}
                  >
                    <Check size={16} aria-hidden="true" />
                    Confirm all ({confirmableItems.length})
                  </button>
                )}
              </div>
            )}
            <ScopeTools review={current} source={[p.source, ...(current.updates ?? []).map(u => u.text)].join('\n\n')} query={query} status={status}
              count={matches.length} onQuery={setQuery} onStatus={setStatus}
              onJump={(id) => setTab('Scope', 'scope-' + id)} />
            {['Requested', 'Confirmed', 'Excluded', 'Unmentioned', 'Assumed'].map((group) => {
              const rows = matches
                .filter(
                  ({ item }) => {
                    const shown = effectiveStatus(item)
                    return (['Confirmed', 'Excluded', 'Unmentioned', 'Assumed'].includes(shown)
                      ? shown
                      : 'Requested') === group
                  },
                )
              if (!rows.length) return null
              return (
                <section key={group}>
                  <div className="scope-group__head">
                    <h3>{group}</h3>
                    <span className="scope-group__count" aria-label={`${rows.length} ${rows.length === 1 ? 'requirement' : 'requirements'}`}>
                      {rows.length}
                    </span>
                  </div>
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
            <div className="flex flex-wrap gap-3 items-center justify-between mb-5">
              <p className="muted text-sm">
                {open.length} open · {pendingAnswers.length} awaiting review ·{' '}
                {flagged.length > 0 && `${flagged.length} flagged · `}
                {current.questions.filter(q => q.acceptedBy).length} accepted
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {can('acceptAnswer') && pendingAnswers.length > 0 && (
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={() => commit({ kind: 'acceptAllAnswers' })}
                  >
                    <Check size={16} aria-hidden="true" />
                    Confirm all ({pendingAnswers.length})
                  </button>
                )}
                <button className="btn small" onClick={() => {
                  setVersion(latest)
                  setHandoff(true)
                  setTab('Brief')
                }}><FileText size={16} /> Developer handoff</button>
              </div>
            </div>
            {!open.length && (
              <div className="panel mb-5">
                No open questions.{' '}
                {flagged.length && canRevise ? (
                  <a className="link" href={projectPath + '/new-version'}>Recheck flagged answers</a>
                ) : <button className="link" onClick={() => setTab('Scope')}>Review scope</button>}
              </div>
            )}
            {current.questions.map((q, i) => {
              const answer = (text: string) => commit({ kind: 'answer', index: i, text })
              return (
                <article
                  className="panel mb-4"
                  key={i + '-' + q.prompt + '-' + (q.askedVersion ?? 1)}
                  id={'question-' + i}
                  tabIndex={-1}
                  aria-label={q.prompt}
                  aria-describedby={'evidence-' + i}
                >
                  <div className="muted text-sm mb-3">
                    Q{i + 1} · Requirement {q.item + 1}{q.related !== undefined && ' + ' + (q.related + 1)}
                    {q.askedBy && ` · Asked by ${actorName(q.askedBy)} in v${majorNum(q.askedVersion)}`}
                    {q.generated && ` · AI review v${majorNum(q.askedVersion)}`}
                  </div>
                  {q.parent !== undefined && (
                    <div className="prior-answer">
                      <button className="link" onClick={() => setTab('Questions', 'question-' + q.parent)}>
                        Follow-up to Q{q.parent + 1}
                      </button>
                      <p className="whitespace-pre-wrap">{current.questions[q.parent].answer}</p>
                    </div>
                  )}
                  <QuestionDetails review={current} question={q} evidenceId={'evidence-' + i} />
                  {q.answer ? (
                    <>
                      <div className="answer mt-4 whitespace-pre-wrap">{q.answer}</div>
                      <p className="muted text-sm mt-3">
                        {q.answeredBy && `Answered by ${actorName(q.answeredBy)} in v${majorNum(q.answeredVersion)} · `}
                        {q.acceptedBy ? `Accepted by ${actorName(q.acceptedBy)} in v${majorNum(q.acceptedVersion)}` :
                          needsClarification(q) ? 'Needs clarification' : 'Awaiting review'}
                      </p>
                      {q.assessment && <div className="prior-answer">
                        <strong>AI review v{majorNum(q.assessment.version)} · {q.assessment.result}</strong>
                        <p>{q.assessment.reason}</p>
                      </div>}
                      <div className="flex flex-wrap items-start gap-3 mt-4">
                        {can('acceptAnswer') && !q.acceptedBy && !needsClarification(q) &&
                          <button className="btn small primary" onClick={() => commit({ kind: 'acceptAnswer', index: i })}>
                            <Check size={16} /> Accept answer
                          </button>}
                        {can('followUp') && canAsk(current, q.item, q.related) &&
                          <QuestionComposer question={q} index={i} commit={commit}
                            suggest={requiresLogin ? undefined : suggest} />}
                      </div>
                    </>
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
                    formatName={actorName}
                  />
                ),
            )}
          </>
        )}
      </fieldset>
      {tab === 'History' && (
        <>
          {[...versionGroups].reverse().map((group) => {
            const startEntry = p.history[group.startIndex]
            const latestEntry = p.history[group.latestIndex]
            const startAfter = group.startIndex === 0 ? summarizeSource(startEntry.after).join('\n') : startEntry.after
            const edits = group.indices.slice(1).reverse()
            return (
              <article className="panel history-entry mb-4" key={group.number}>
                <header className="history-head">
                  <div className="history-title">
                    <div className="history-heading">
                      <span className="badge history-version">Version {group.number}</span>
                      <span className="badge history-status" data-state={historyStatus(startEntry, group.startIndex)}>
                        {historyStatus(startEntry, group.startIndex)}
                      </span>
                      <h3>
                        {startEntry.change}
                        {group.actionsCount > 0 && ` · ${group.actionsCount} ${group.actionsCount === 1 ? 'edit' : 'edits'}`}
                      </h3>
                    </div>
                    <p className="history-meta muted">
                      {actorName(latestEntry.actor)} · {new Date(latestEntry.time).toLocaleString()}
                    </p>
                  </div>
                  <button
                    className="btn small history-view"
                    onClick={() => {
                      setShowAllEdits(false)
                      setVersion(group.latestIndex)
                      setHandoff(false)
                      setTab('Brief')
                      window.scrollTo(0, 0)
                    }}
                  >
                    View brief v{group.number}
                  </button>
                </header>
                <div className="history-changes">
                  {startEntry.before && (
                    <div className="history-box is-before">
                      <LabeledText
                        label="Before · "
                        text={startEntry.before}
                        questions={group.startIndex > 0 ? p.history[group.startIndex - 1].questions : startEntry.questions}
                      />
                    </div>
                  )}
                  <div className="history-box is-after">
                    <LabeledText label="After · " text={startAfter} questions={startEntry.questions} />
                  </div>
                </div>
                {edits.length > 0 && (
                  <details className="history-version-details">
                    <summary>
                      Show {edits.length} {edits.length === 1 ? 'edit' : 'edits'} in Version {group.number}
                    </summary>
                    <div className="history-version-list">
                      {edits.map((i) => {
                        const v = p.history[i]
                        const changedItems = i > 0 && /^(Undo: )?Answered:/.test(v.change)
                          ? v.items
                              .map((item, id) => ({ item, id, prior: p.history[i - 1].items[id] }))
                              .filter(({ item, prior }) => prior && prior.text !== item.text)
                          : []
                        return (
                          <div className="history-subentry" key={i}>
                            <div className="history-head">
                              <div className="history-title">
                                <div className="history-heading">
                                  <span className="badge history-version">Edit {i - group.startIndex}</span>
                                  <span className="badge history-status" data-state={historyStatus(v, i)}>
                                    {historyStatus(v, i)}
                                  </span>
                                  <h4>{v.change}</h4>
                                </div>
                                <p className="history-meta muted">
                                  {actorName(v.actor)} · {new Date(v.time).toLocaleString()}
                                </p>
                              </div>
                              <button
                                className="btn small history-view"
                                onClick={() => {
                                  setShowAllEdits(true)
                                  setVersion(i)
                                  setHandoff(false)
                                  setTab('Brief')
                                  window.scrollTo(0, 0)
                                }}
                              >
                                View brief
                              </button>
                            </div>
                            <div className="history-changes mt-3">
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
                                <LabeledText label="After · " text={v.after} questions={v.questions} />
                              </div>
                            </div>
                            {changedItems.length > 0 && (
                              <div className="history-requirements mt-3">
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
                          </div>
                        )
                      })}
                    </div>
                  </details>
                )}
              </article>
            )
          })}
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
                          {actorName(latestEntry.actor)} · {new Date(latestEntry.time).toLocaleString()} ·{' '}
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
                                    {actorName(entry.actor)} · {new Date(entry.time).toLocaleString()}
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
      {report && (
        <>
          <div className="no-print flex items-center justify-between flex-wrap gap-3 mb-4">
            <div className="brief-modes" role="group" aria-label="Brief format">
              <button aria-pressed={!handoff} onClick={() => setHandoff(false)}>Full brief</button>
              <button aria-pressed={handoff} onClick={() => setHandoff(true)}>Developer handoff</button>
            </div>
            {canRevise &&
              <button className="btn small primary" disabled={!!pending}
                onClick={() => { location.hash = projectPath + '/new-version' }}>
                <Plus size={16} /> Create new version
              </button>}
          </div>
          <div className="no-print flex flex-wrap items-center gap-3 mb-6">
            <span className="ui-select-wrap is-compact">
              <select
                className="ui-select"
                aria-label="Brief version"
                value={version}
                onChange={(e) => setVersion(Number(e.target.value))}
              >
                {showAllEdits
                  ? p.history.map((entry, i) => (
                      <option key={i} value={i}>
                        Version {i + 1} · {historyStatus(entry, i)}
                      </option>
                    ))
                  : versionGroups.map((group) => (
                      <option key={group.latestIndex} value={group.latestIndex}>
                        Version {group.number}
                      </option>
                    ))}
              </select>
              <ChevronDown className="ui-select-chevron" size={16} aria-hidden="true" />
            </span>
            {hasExtraEdits && (
              <button
                type="button"
                className={'btn small risk-chip' + (showAllEdits ? ' active' : '')}
                aria-pressed={showAllEdits}
                onClick={() => {
                  const next = !showAllEdits
                  setShowAllEdits(next)
                  if (!next) {
                    const group = versionGroups.find(g => version >= g.startIndex && version <= g.latestIndex)
                    if (group) setVersion(group.latestIndex)
                  }
                }}
              >
                All edits · {p.history.length}
              </button>
            )}
            <button className="btn small primary" disabled={!!exporting} onClick={() => exportReport('PDF')}>
              <Download size={16} /> {exporting === 'PDF' ? 'Creating PDF…' : 'Download PDF'}
            </button>
            <button className="btn small" onClick={() => window.print()}>
              <Printer size={16} />
              Print / Save PDF
            </button>
            <button className="btn small" disabled={!!exporting} onClick={() => exportReport('DOCX')}>
              <Download size={16} />
              Download DOCX
            </button>
            {!handoff && access?.archiveEnabled && archivedBrief && (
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
          <article className="panel brief">
            <h2>{report.name} · {report.title}</h2>
            <p className="muted text-sm mt-2">{report.author}</p>
            <dl className="brief-summary">
              {report.metrics.map(m => <div key={m.label}><dt>{m.label}</dt><dd>{m.count}</dd></div>)}
            </dl>
            <div className="brief-update"><strong>Version update</strong> {report.change}</div>
            {report.sections.map(({ title, entries }) => (
              <section key={title}>
                <h3>{title}</h3>
                {entries.map((entry, i) => (
                  <div className={'structured-item' + (entry.answer ? ' qa-entry' : '')} key={i}>
                    <p className={'whitespace-pre-wrap' + (entry.answer ? ' qa-question' : '')}>{entry.text}</p>
                    {entry.detail && <small>{entry.detail}</small>}
                    {entry.answer && <>
                      <p className="qa-answer whitespace-pre-wrap">{entry.answer}</p>
                      <small data-accepted={entry.accepted}>{entry.decision}</small>
                    </>}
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

function QuestionComposer({ question, index, commit, suggest }: {
  question?: Question
  index: number
  commit: Commit
  suggest?: (question: Question, signal: AbortSignal) => Promise<string>
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function generate() {
    if (!question || !suggest || loading) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setNotice('')
    try {
      const draft = await suggest(question, controller.signal)
      if (controller.signal.aborted) return
      if (draft) setText(draft)
      else setNotice('No new question suggested. You can still write your own.')
    } catch (error) {
      if (!controller.signal.aborted) setNotice(draftError(error))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  if (!editing) return (
    <button type="button" className="btn small" onClick={() => setEditing(true)}>
      {question ? 'Ask follow-up' : 'Ask a question'}
    </button>
  )
  return (
    <form className="w-full" onSubmit={async event => {
      event.preventDefault()
      if (text.trim() && await commit({ kind: question ? 'followUp' : 'ask', index, text: text.trim() })) {
        setText('')
        setEditing(false)
      }
    }}>
      <label>{question ? 'Follow-up question' : 'Question for the client'}
        <textarea autoFocus required maxLength={1000} rows={3} value={text} disabled={loading}
          placeholder="What does the team still need to know?" onChange={event => setText(event.target.value)} />
      </label>
      {question && !text && !loading && <button type="button" className="question-suggestion"
        onClick={() => setText(suggestFollowUp(question))}>
        <span>Use suggestion</span> {suggestFollowUp(question)}
      </button>}
      {suggest && !text && <div className="my-3">
        <button type="button" className="link" disabled={loading} onClick={generate}>
          {loading ? 'Drafting…' : 'Suggest with Gemini'}
        </button>
        <p className="muted text-sm">Sends the linked requirements and their conversation to Gemini for a draft.</p>
      </div>}
      {notice && <p role="status">{notice}</p>}
      <p className="muted text-sm my-3">Posting reopens the linked requirements for review and clears their current criteria. Earlier versions stay available.</p>
      <div className="flex gap-3">
        <button className="btn small primary" disabled={!text.trim()}>Post question</button>
        <button className="btn small" type="button" onClick={() => {
          request.current?.abort()
          setLoading(false)
          setNotice('')
          setEditing(false)
        }}>Cancel</button>
      </div>
    </form>
  )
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
  const displayStatus = effectiveStatus(item)
  const linkedQuestions = questionsList.filter((q) => q.item === id || q.related === id)
  const openCount = linkedQuestions.filter((q) => !q.answer?.trim()).length
  const security = isSecurityRisk(item, linkedQuestions)
  return (
    <article className="panel mb-4" id={'scope-' + id} tabIndex={-1} aria-label={item.text}>
      <div className="flex flex-wrap items-center gap-3 muted text-sm">
        <span className="badge" data-state={displayStatus}>{displayStatus}</span>
        {item.status === 'Needs review' && displayStatus === 'Confirmed' && (
          openCount > 0 ? (
            <span className="badge" data-state="Ambiguous">
              {openCount} {openCount === 1 ? 'open question' : 'open questions'}
            </span>
          ) : !item.criterion && (
            <span className="badge" data-state="Unmentioned">
              Criterion pending
            </span>
          )
        )}
        {security.length > 0 && (
          <span className="badge" data-state="Security" title={security.join(' · ')}>
            Security risk
          </span>
        )}
        {item.category} ·{' '}
        {item.source
          ? item.status === 'Assumed'
            ? 'Client assumption'
            : 'Client statement'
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
        {!editing && can('ask') && !['Excluded', 'Unmentioned', 'Assumed'].includes(item.status) &&
          <QuestionComposer index={id} commit={commit} />}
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

function Criterion({ item, id, commit, can, questionsList, decision, formatName }: ItemProps & {
  decision?: { status: string; actor: string; time: string }
  formatName: (actor?: string) => string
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
            {decision.status} by {formatName(decision.actor)} · {new Date(decision.time).toLocaleString()}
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
