import { useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  FileText,
  ListChecks,
  MessagesSquare,
  Sparkles,
  UserRound,
} from './icons'
import {
  buildVersionComparison,
  formatActor,
  historyStatus,
  needsClarification,
  projectVersions,
  splitClarifiedText,
  versionNumberForIndex,
  type Item,
  type Project,
  type Question,
  type QuestionComparisonEntry,
  type QuestionComparisonStatus,
  type Revision,
} from './model'
import './version-comparison.css'

type SectionFilter = 'all' | 'questions' | 'requirements' | 'criteria' | 'updates' | 'unchanged'

const questionTypeMeta: Record<Question['type'], { label: string; tone: string }> = {
  Conflict: { label: 'Potential conflict', tone: 'invalid' },
  Ambiguous: { label: 'Vague wording', tone: 'warn' },
  Missing: { label: 'Missing information', tone: 'accent' },
}

const questionChangeLabels: Record<QuestionComparisonStatus, { label: string; tone: string }> = {
  added: { label: 'Added', tone: 'accent' },
  removed: { label: 'Removed', tone: 'neutral' },
  answered: { label: 'Answered', tone: 'accent' },
  assessed: { label: 'AI reviewed', tone: 'accent' },
  accepted: { label: 'Accepted', tone: 'valid' },
  reopened: { label: 'Reopened', tone: 'invalid' },
  updated: { label: 'Updated', tone: 'accent' },
  unchanged: { label: 'Unchanged', tone: 'neutral' },
}

const itemStatusTone = (status: string) => {
  if (status === 'Confirmed' || status === 'Approved') return 'valid'
  if (status === 'Conflicting' || status === 'Rejected') return 'invalid'
  if (status === 'Ambiguous' || status === 'Proposed') return 'warn'
  if (status === 'Excluded' || status === 'Unmentioned') return 'neutral'
  return 'accent'
}

function count(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's')
}

function versionStatusTone(version: Revision, index: number) {
  const status = historyStatus(version, index)
  if (status === 'Approved' || status === 'Confirmed' || status === 'Accepted') return 'valid'
  if (status === 'Conflicting' || status === 'Rejected') return 'invalid'
  if (status === 'Ambiguous' || status === 'Proposed' || status === 'Undone') return 'warn'
  if (status === 'Excluded' || status === 'Unmentioned') return 'neutral'
  return 'accent'
}

function validationBadge(entry: QuestionComparisonEntry) {
  const target = entry.after ?? entry.before
  if (!target?.answer?.trim()) {
    return { label: 'Unanswered', tone: 'neutral', icon: null }
  }
  if (!target.assessment) {
    return { label: 'Pending AI check', tone: 'neutral', icon: null }
  }
  if (target.assessment.result === 'Valid') {
    return { label: 'Valid answer', tone: 'valid', icon: 'check' as const }
  }
  return {
    label: `Not valid · ${target.assessment.result}`,
    tone: target.assessment.result === 'Conflict' ? 'invalid' : 'warn',
    icon: 'alert' as const,
  }
}

function StructuredRequirementText({ text, questions }: { text: string; questions: Question[] }) {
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
          <p className="vc-req-text whitespace-pre-wrap" key={index}>{segment.text}</p>
        ),
      )}
    </>
  )
}

function QuestionSide({
  question,
  versionNumber,
  side,
  missingText,
  previousAcceptedBy,
  fmtV,
  formatName,
}: {
  question?: Question
  versionNumber: number
  side: 'before' | 'after'
  missingText: string
  previousAcceptedBy?: string
  fmtV: (rev?: number) => number | undefined
  formatName: (actor?: string) => string
}) {
  const isAfter = side === 'after'
  if (!question) {
    return (
      <div className={'vc-col is-empty' + (isAfter ? ' is-after' : '')}>
        <p className="vc-col-label">
          <span>{isAfter ? 'Answer & review' : 'Question & state'} · v{versionNumber}</span>
        </p>
        <p className="vc-answer-empty">{missingText}</p>
      </div>
    )
  }
  const hasAnswer = Boolean(question.answer?.trim())
  const clearedAcceptance = Boolean(isAfter && previousAcceptedBy && !question.acceptedBy && needsClarification(question))
  return (
    <div className={'vc-col' + (isAfter ? ' is-after' : '')}>
      <p className="vc-col-label">
        <span>{isAfter ? 'Answer & review' : 'Question & state'} · v{versionNumber}</span>
        <span className="vc-badge" data-tone={hasAnswer ? (question.acceptedBy ? 'valid' : 'accent') : 'neutral'}>
          {hasAnswer ? (question.acceptedBy ? 'Accepted' : 'Answered') : 'Open'}
        </span>
      </p>
      {hasAnswer ? (
        <div className="vc-answer-box">{question.answer!.trim()}</div>
      ) : (
        <p className="vc-answer-empty">
          {isAfter ? 'Still unanswered (open question)' : 'No answer recorded yet (open question)'}
        </p>
      )}
      <dl className="vc-meta-list">
        <div className="vc-meta-row">
          <dt>Answer agent</dt>
          <dd>
            {hasAnswer ? (
              question.answeredBy ? (
                <span className="vc-actor">
                  <UserRound size={13} aria-hidden="true" />
                  {formatName(question.answeredBy)}
                  {question.answeredVersion ? ` · v${fmtV(question.answeredVersion)}` : ''}
                </span>
              ) : (
                'Answer recorded'
              )
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div className="vc-meta-row">
          <dt>Acceptance</dt>
          <dd
            className={
              question.acceptedBy
                ? 'is-valid'
                : clearedAcceptance
                  ? 'is-invalid'
                  : needsClarification(question)
                    ? 'is-warn'
                    : undefined
            }
          >
            {question.acceptedBy
              ? `Accepted by ${formatName(question.acceptedBy)}${question.acceptedVersion ? ` · v${fmtV(question.acceptedVersion)}` : ''}`
              : clearedAcceptance
                ? `Cleared — was accepted by ${formatName(previousAcceptedBy)}`
                : needsClarification(question)
                  ? 'Needs clarification'
                  : hasAnswer
                    ? 'Awaiting review'
                    : 'Not answered'}
          </dd>
        </div>
        {!isAfter && question.assessment && (
          <div className="vc-meta-row">
            <dt>AI check</dt>
            <dd className={question.assessment.result === 'Valid' ? 'is-valid' : question.assessment.result === 'Conflict' ? 'is-invalid' : 'is-warn'}>
              {question.assessment.result} · v{fmtV(question.assessment.version)} — {question.assessment.reason}
            </dd>
          </div>
        )}
      </dl>
    </div>
  )
}

function ValidityBanner({
  entry,
  toVersion,
  fmtV,
  formatName,
}: {
  entry: QuestionComparisonEntry
  toVersion: number
  fmtV: (rev?: number) => number | undefined
  formatName: (actor?: string) => string
}) {
  const target = entry.after ?? entry.before
  if (!target?.answer?.trim()) return null

  const assessment = target.assessment
  if (!assessment) {
    return (
      <div className="vc-verdict">
        <div className="vc-verdict-head">
          <span className="vc-verdict-title">Not yet validated by AI</span>
          <span className="vc-verdict-agent">
            <Sparkles size={13} aria-hidden="true" />
            AI review pending
          </span>
        </div>
        <p className="vc-verdict-note">
          {entry.change === 'removed'
            ? 'This answer was removed before an AI validity statement was recorded.'
            : 'No AI validity statement is recorded for this answer yet. Run a new version review to check whether it is valid.'}
        </p>
      </div>
    )
  }

  const isValid = assessment.result === 'Valid'
  const isConflict = assessment.result === 'Conflict'
  const cleared = Boolean(entry.before?.acceptedBy && !entry.after?.acceptedBy && !isValid)
  const headline = isValid
    ? 'Valid answer — addresses this question'
    : isConflict
      ? 'Not valid — conflicts with another requirement'
      : assessment.result === 'Ambiguous'
        ? 'Not valid — answer is ambiguous or untestable'
        : 'Not valid — answer is missing key details'

  return (
    <div className={'vc-verdict ' + (isValid ? 'is-valid' : isConflict ? 'is-invalid' : 'is-warn')}>
      <div className="vc-verdict-head">
        <span className="vc-verdict-title">
          {isValid ? <Check size={15} aria-hidden="true" /> : <AlertTriangle size={15} aria-hidden="true" />}
          {headline}
        </span>
        <span className="vc-verdict-agent">
          <Sparkles size={13} aria-hidden="true" />
          AI review agent (Gemini) · v{fmtV(assessment.version)}
        </span>
      </div>
      <p className="vc-verdict-statement">{assessment.reason}</p>
      {cleared && (
        <p className="vc-verdict-note">
          Previous acceptance by {formatName(entry.before!.acceptedBy)} was cleared in v{toVersion} because this answer needs clarification.
        </p>
      )}
    </div>
  )
}

function QuestionCard({
  entry,
  fromVersion,
  toVersion,
  fmtV,
  formatName,
}: {
  entry: QuestionComparisonEntry
  fromVersion: number
  toVersion: number
  fmtV: (rev?: number) => number | undefined
  formatName: (actor?: string) => string
}) {
  const typeMeta = questionTypeMeta[entry.type]
  const changeMeta = questionChangeLabels[entry.change]
  const badge = validationBadge(entry)
  const targetLabel = entry.relatedIndex !== undefined
    ? `R${entry.itemIndex + 1} + R${entry.relatedIndex + 1}`
    : `R${entry.itemIndex + 1}`

  return (
    <article className="panel vc-card">
      <div className="vc-card-head">
        <div className="vc-badges">
          <span className="vc-badge" data-tone="accent">Q{entry.displayIndex}</span>
          <span className="vc-badge" data-tone="neutral">{targetLabel}</span>
          <span className="vc-badge" data-tone={typeMeta.tone}>{typeMeta.label}</span>
          <span className="vc-badge" data-tone={changeMeta.tone}>
            {changeMeta.label}
            {entry.change === 'added' || entry.change === 'removed' ? ` in v${toVersion}` : ''}
          </span>
        </div>
        <span className="vc-badge" data-tone={badge.tone}>
          {badge.icon === 'check' && <Check size={13} aria-hidden="true" />}
          {badge.icon === 'alert' && <AlertTriangle size={13} aria-hidden="true" />}
          {badge.label}
        </span>
      </div>

      <h4 className="vc-question-prompt">{entry.prompt}</h4>

      <div className="vc-origin">
        <span className={'vc-actor' + (entry.askedByKind === 'ai' ? ' is-ai' : '')}>
          {entry.askedByKind === 'ai'
            ? <Sparkles size={13} aria-hidden="true" />
            : <UserRound size={13} aria-hidden="true" />}
          Asked by {formatName(entry.askedBy)}
          {entry.askedVersion ? ` · v${fmtV(entry.askedVersion)}` : ''}
        </span>
        {entry.parentNumber !== undefined && (
          <span>
            Follow-up to Q{entry.parentNumber}
            {entry.parentPrompt ? `: “${entry.parentPrompt}”` : ''}
          </span>
        )}
      </div>

      {entry.sources.length > 0 && (
        <details className="vc-context">
          <summary>
            Linked {entry.sources.length === 1 ? 'requirement statement' : 'requirement statements'} ({targetLabel})
          </summary>
          <div className="vc-context-body">
            {entry.sources.map((source) => (
              <div key={source.index}>
                <small className="conflict-statement-label">Requirement {source.index + 1}</small>
                <blockquote className="whitespace-pre-wrap">{source.text}</blockquote>
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="vc-compare-grid">
        <QuestionSide
          question={entry.before}
          versionNumber={fromVersion}
          side="before"
          missingText={`Not yet added in v${fromVersion}.`}
          fmtV={fmtV}
          formatName={formatName}
        />
        <QuestionSide
          question={entry.after}
          versionNumber={toVersion}
          side="after"
          missingText={`Removed in v${toVersion}.`}
          previousAcceptedBy={entry.before?.acceptedBy}
          fmtV={fmtV}
          formatName={formatName}
        />
      </div>

      <ValidityBanner entry={entry} toVersion={toVersion} fmtV={fmtV} formatName={formatName} />
    </article>
  )
}

function StatusTransition({ before, after }: { before?: string; after?: string }) {
  if (before && after && before !== after) {
    return (
      <span className="vc-status-transition">
        <span className="vc-badge" data-tone={itemStatusTone(before)}>{before}</span>
        <ArrowRight size={13} aria-hidden="true" />
        <span className="vc-badge" data-tone={itemStatusTone(after)}>{after}</span>
      </span>
    )
  }
  const current = after ?? before
  if (!current) return null
  return <span className="vc-badge" data-tone={itemStatusTone(current)}>{current}</span>
}

function RequirementCard({
  index,
  change,
  before,
  after,
  categoryChanged,
  fromRev,
  toRev,
  fromVersion,
  toVersion,
}: {
  index: number
  change: 'added' | 'removed' | 'modified'
  before?: Item
  after?: Item
  categoryChanged: boolean
  fromRev: Revision
  toRev: Revision
  fromVersion: number
  toVersion: number
}) {
  const category = (after ?? before)?.category
  const changeLabel = change === 'added' ? 'Added' : change === 'removed' ? 'Removed' : 'Modified'
  return (
    <article className="panel vc-card">
      <div className="vc-card-head">
        <div className="vc-badges">
          <span className="vc-badge" data-tone="accent">Requirement {index + 1}</span>
          {category && (
            <span className="vc-badge" data-tone="neutral">
              {categoryChanged && before && after ? `${before.category} → ${after.category}` : category}
            </span>
          )}
          <span className="vc-badge" data-tone={change === 'removed' ? 'neutral' : 'accent'}>
            {changeLabel}
          </span>
        </div>
        <StatusTransition before={before?.status} after={after?.status} />
      </div>
      <div className="vc-compare-grid">
        <div className={'vc-col' + (!before ? ' is-empty' : '')}>
          <p className="vc-col-label">Before · v{fromVersion}</p>
          {before ? (
            <StructuredRequirementText text={before.text} questions={fromRev.questions} />
          ) : (
            <p className="vc-answer-empty">Not yet added in v{fromVersion}.</p>
          )}
        </div>
        <div className={'vc-col is-after' + (!after ? ' is-empty' : '')}>
          <p className="vc-col-label">After · v{toVersion}</p>
          {after ? (
            <StructuredRequirementText text={after.text} questions={toRev.questions} />
          ) : (
            <p className="vc-answer-empty">Removed in v{toVersion}.</p>
          )}
        </div>
      </div>
    </article>
  )
}

export function VersionComparison({
  project,
  back,
  formatName = (actor) => formatActor(actor),
}: {
  project: Project
  back: string
  formatName?: (actor?: string) => string
}) {
  const { history } = project
  const versionGroups = projectVersions(history)
  const hasExtraEdits = history.length > versionGroups.length
  const canCompareVersions = versionGroups.length >= 2
  const [showAllEdits, setShowAllEdits] = useState(!canCompareVersions)
  const [from, setFrom] = useState(() => (canCompareVersions ? versionGroups[0].latestIndex : 0))
  const [to, setTo] = useState(() =>
    canCompareVersions ? versionGroups[versionGroups.length - 1].latestIndex : history.length - 1,
  )
  const [filter, setFilter] = useState<SectionFilter>('all')

  const options = showAllEdits
    ? history.map((entry, i) => ({
        value: i,
        number: i + 1,
        label: `Edit ${i + 1} · ${historyStatus(entry, i)}`,
        group: undefined,
      }))
    : versionGroups.map((group) => ({
        value: group.latestIndex,
        number: group.number,
        label: `Version ${group.number}`,
        group,
      }))
  const safeFrom = options.some(o => o.value === from) ? from : (options[0]?.value ?? 0)
  const safeTo = options.some(o => o.value === to && o.value > safeFrom)
    ? to
    : (options.at(-1)?.value ?? history.length - 1)

  const fmtV = (rev?: number) =>
    rev ? (showAllEdits ? rev : versionNumberForIndex(history, rev - 1)) : rev

  const data = buildVersionComparison(project, safeFrom, safeTo)
  const { summary } = data
  const fromVersion = showAllEdits ? safeFrom + 1 : versionNumberForIndex(history, safeFrom)
  const toVersion = showAllEdits ? safeTo + 1 : versionNumberForIndex(history, safeTo)

  const filterChips: { value: SectionFilter; label: string; count: number; show: boolean }[] = [
    { value: 'all', label: 'All changes', count: summary.totalChanges, show: true },
    { value: 'questions', label: 'Questions & answers', count: summary.changedQuestions, show: true },
    { value: 'requirements', label: 'Requirements', count: summary.requirementsChanged, show: true },
    { value: 'criteria', label: 'Criteria', count: summary.criteriaChanged, show: true },
    { value: 'updates', label: 'Client updates', count: summary.updatesChanged, show: summary.updatesChanged > 0 },
    { value: 'unchanged', label: 'Unchanged questions', count: summary.unchangedQuestions, show: summary.unchangedQuestions > 0 },
  ]
  const visibleChip = filterChips.find(chip => chip.value === filter)
  const activeFilter: SectionFilter =
    visibleChip && visibleChip.show && (visibleChip.value === 'all' || visibleChip.count > 0)
      ? filter
      : 'all'

  const showQuestions = activeFilter === 'all' || activeFilter === 'questions'
  const showRequirements = activeFilter === 'all' || activeFilter === 'requirements'
  const showCriteria = activeFilter === 'all' || activeFilter === 'criteria'
  const showUpdates = activeFilter === 'all' || activeFilter === 'updates'
  const showUnchangedOnly = activeFilter === 'unchanged'

  const qaDetails = [
    summary.answeredChanges ? count(summary.answeredChanges, 'answer') : '',
    summary.addedQuestions ? `${summary.addedQuestions} added` : '',
    summary.reopenedAnswers ? `${summary.reopenedAnswers} reopened` : '',
    summary.removedQuestions ? `${summary.removedQuestions} removed` : '',
  ].filter(Boolean).join(' · ') || 'No Q&A changes'

  return (
    <div className="workspace version-diff">
      <a className="link mb-6" href={back}><ArrowLeft size={16} aria-hidden="true" /> Back to project</a>
      <h1>Compare versions</h1>
      <div className="flex flex-wrap items-center justify-between gap-3 mt-2 mb-6">
        <p className="muted">{project.name}</p>
        {hasExtraEdits && canCompareVersions && (
          <button
            type="button"
            className={'btn small risk-chip' + (showAllEdits ? ' active' : '')}
            aria-pressed={showAllEdits}
            onClick={() => {
              const next = !showAllEdits
              setShowAllEdits(next)
              if (next) {
                setFrom(0)
                setTo(history.length - 1)
              } else {
                setFrom(versionGroups[0].latestIndex)
                setTo(versionGroups[versionGroups.length - 1].latestIndex)
              }
            }}
          >
            All edits · {history.length}
          </button>
        )}
      </div>
      {history.length < 2 ? <p className="panel">Save another version to compare changes.</p> : <>
        <div className="grid sm:grid-cols-2 gap-3">
          {[safeFrom, safeTo].map((index, side) => {
            const version = history[index]
            const group = showAllEdits ? undefined : versionGroups.find(g => g.latestIndex === index)
            const displayEntry = group ? history[group.startIndex] : version
            const displayIndex = group ? group.startIndex : index
            const open = version.questions.filter(q => !q.answer?.trim())
            const conflicts = open.filter(q => q.type === 'Conflict').length
            const accepted = version.questions.filter(q => q.acceptedBy).length
            const valid = version.questions.filter(q => q.answer?.trim() && q.assessment?.result === 'Valid').length
            const flagged = version.questions.filter(needsClarification).length
            const status = historyStatus(displayEntry, displayIndex)
            return (
              <div className="panel vc-picker-card" key={side}>
                <label className="vc-picker-label">
                  <span>{side ? 'Later version' : 'Earlier version'}</span>
                  <span className="ui-select-wrap is-full">
                    <select
                      className="ui-select"
                      value={index}
                      onChange={e => (side ? setTo : setFrom)(Number(e.target.value))}
                    >
                      {options.map((opt) => (side ? opt.value > safeFrom : opt.value < safeTo) &&
                        <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                    <ChevronDown className="ui-select-chevron" size={16} aria-hidden="true" />
                  </span>
                </label>

                <div className="vc-picker-status">
                  <span className="vc-badge" data-tone={versionStatusTone(displayEntry, displayIndex)}>{status}</span>
                  <span className="vc-picker-change">
                    {displayEntry.change === 'Requirements reviewed' ? displayEntry.after : displayEntry.change}
                    {group && group.actionsCount > 0
                      ? ` · ${group.actionsCount} ${group.actionsCount === 1 ? 'edit' : 'edits'}`
                      : ''}
                  </span>
                </div>

                <p className="vc-picker-meta">{formatName(version.actor)} · {new Date(version.time).toLocaleString()}</p>

                <dl className="vc-picker-stats">
                  <div className="vc-mini-stat">
                    <dt>Requirements</dt>
                    <dd>{version.items.length}</dd>
                  </div>
                  <div className="vc-mini-stat">
                    <dt>Open questions</dt>
                    <dd>{open.length}</dd>
                  </div>
                  <div className={'vc-mini-stat' + (conflicts > 0 ? ' is-alert' : '')}>
                    <dt>Conflicts</dt>
                    <dd>{conflicts}</dd>
                  </div>
                  <div className={'vc-mini-stat' + (accepted > 0 ? ' is-valid' : '')}>
                    <dt>Accepted answers</dt>
                    <dd>{accepted}</dd>
                  </div>
                  {(valid > 0 || flagged > 0) && (
                    <>
                      <div className={'vc-mini-stat' + (valid > 0 ? ' is-valid' : '')}>
                        <dt>AI valid</dt>
                        <dd>{valid}</dd>
                      </div>
                      <div className={'vc-mini-stat' + (flagged > 0 ? ' is-warn' : '')}>
                        <dt>AI flagged</dt>
                        <dd>{flagged}</dd>
                      </div>
                    </>
                  )}
                </dl>

                <details className="vc-picker-source">
                  <summary>Client requirements</summary>
                  <p className="whitespace-pre-wrap">{project.source}</p>
                  {version.updates?.map(update => (
                    <div key={update.version} className="mt-3">
                      <strong>Update · v{update.version}</strong>
                      <p className="whitespace-pre-wrap">{update.text}</p>
                    </div>
                  ))}
                </details>
              </div>
            )
          })}
        </div>

        <section className="vc-summary-bar" aria-label="Comparison summary">
          <div className="vc-summary-head">
            <h2 aria-live="polite">
              {count(summary.totalChanges, 'change')} · v{fromVersion} → v{toVersion}
            </h2>
            <span className="muted text-sm">
              {count(summary.openQuestions, 'open question')} in v{toVersion}
            </span>
          </div>

          <div className="vc-summary-grid">
            <div className="vc-stat">
              <strong>{summary.changedQuestions}</strong>
              <span>Q&amp;A changes</span>
              <small>{qaDetails}</small>
            </div>
            <div className={'vc-stat' + (summary.validAnswers > 0 ? ' is-valid' : '')}>
              <strong>{summary.validAnswers}</strong>
              <span>Valid answers</span>
              <small>Verified by AI review in v{toVersion}</small>
            </div>
            <div className={'vc-stat' + (summary.invalidAnswers > 0 ? ' is-invalid' : summary.pendingAiAnswers > 0 ? ' is-warn' : '')}>
              <strong>{summary.invalidAnswers}</strong>
              <span>Flagged / not valid</span>
              <small>
                {summary.invalidAnswers > 0
                  ? `${count(summary.invalidAnswers, 'answer')} need${summary.invalidAnswers === 1 ? 's' : ''} clarification` +
                    (summary.pendingAiAnswers > 0 ? ` · ${summary.pendingAiAnswers} pending` : '')
                  : summary.pendingAiAnswers > 0
                    ? `${summary.pendingAiAnswers} pending AI check`
                    : summary.validAnswers > 0
                      ? 'All checked answers valid'
                      : 'No checked answers yet'}
              </small>
            </div>
            <div className="vc-stat">
              <strong>{summary.requirementsChanged + summary.criteriaChanged}</strong>
              <span>Scope &amp; criteria</span>
              <small>
                {count(summary.requirementsChanged, 'requirement')} · {count(summary.criteriaChanged, 'criterion')}
              </small>
            </div>
          </div>
        </section>

        <div className="vc-filters" role="group" aria-label="Filter comparison sections">
          {filterChips.filter(chip => chip.show).map(chip => (
            <button
              key={chip.value}
              type="button"
              className={'btn small risk-chip' + (activeFilter === chip.value ? ' active' : '')}
              aria-pressed={activeFilter === chip.value}
              disabled={chip.value !== 'all' && chip.count === 0}
              onClick={() => setFilter(chip.value)}
            >
              {chip.label} · {chip.count}
            </button>
          ))}
        </div>

        {!summary.totalChanges && !showUnchangedOnly && (
          <p className="panel mb-6">Scope, questions and criteria are unchanged.</p>
        )}

        {showQuestions && data.questions.length > 0 && (
          <section className="vc-section" aria-labelledby="vc-questions-heading">
            <div className="vc-section-head">
              <h3 id="vc-questions-heading">
                <MessagesSquare size={19} aria-hidden="true" />
                Questions &amp; answers
              </h3>
              <span className="vc-section-count">
                {count(data.questions.length, 'changed question')} · v{fromVersion} vs v{toVersion}
              </span>
            </div>
            {data.questions.map(entry => (
              <QuestionCard
                key={entry.key}
                entry={entry}
                fromVersion={fromVersion}
                toVersion={toVersion}
                fmtV={fmtV}
                formatName={formatName}
              />
            ))}
          </section>
        )}

        {showRequirements && data.requirements.length > 0 && (
          <section className="vc-section" aria-labelledby="vc-requirements-heading">
            <div className="vc-section-head">
              <h3 id="vc-requirements-heading">
                <FileText size={19} aria-hidden="true" />
                Requirements
              </h3>
              <span className="vc-section-count">
                {count(data.requirements.length, 'requirement change')}
              </span>
            </div>
            {data.requirements.map(entry => (
              <RequirementCard
                key={entry.index}
                index={entry.index}
                change={entry.change}
                before={entry.before}
                after={entry.after}
                categoryChanged={entry.categoryChanged}
                fromRev={history[safeFrom]}
                toRev={history[safeTo]}
                fromVersion={fromVersion}
                toVersion={toVersion}
              />
            ))}
          </section>
        )}

        {showCriteria && data.criteria.length > 0 && (
          <section className="vc-section" aria-labelledby="vc-criteria-heading">
            <div className="vc-section-head">
              <h3 id="vc-criteria-heading">
                <ListChecks size={19} aria-hidden="true" />
                Acceptance criteria
              </h3>
              <span className="vc-section-count">
                {count(data.criteria.length, 'criterion change')}
              </span>
            </div>
            {data.criteria.map(entry => {
              const changeLabel = entry.change === 'added' ? 'Created' : entry.change === 'removed' ? 'Cleared' : 'Updated'
              return (
                <article className="panel vc-card" key={entry.index}>
                  <div className="vc-card-head">
                    <div className="vc-badges">
                      <span className="vc-badge" data-tone="accent">Criterion {entry.index + 1}</span>
                      <span className="vc-badge" data-tone="neutral">R{entry.index + 1}</span>
                      <span className="vc-badge" data-tone={entry.change === 'removed' ? 'neutral' : 'accent'}>
                        {changeLabel}
                      </span>
                    </div>
                    <StatusTransition before={entry.before?.status} after={entry.after?.status} />
                  </div>
                  {entry.requirementText && (
                    <div className="vc-req-ref">
                      <strong>Requirement {entry.index + 1}</strong>
                      {entry.requirementText}
                    </div>
                  )}
                  <div className="vc-compare-grid">
                    <div className={'vc-col' + (!entry.before ? ' is-empty' : '')}>
                      <p className="vc-col-label">Before · v{fromVersion}</p>
                      {entry.before ? (
                        <p className="vc-req-text whitespace-pre-wrap">{entry.before.text}</p>
                      ) : (
                        <p className="vc-answer-empty">No criterion drafted in v{fromVersion}.</p>
                      )}
                    </div>
                    <div className={'vc-col is-after' + (!entry.after ? ' is-empty' : '')}>
                      <p className="vc-col-label">After · v{toVersion}</p>
                      {entry.after ? (
                        <p className="vc-req-text whitespace-pre-wrap">{entry.after.text}</p>
                      ) : (
                        <p className="vc-answer-empty">Criterion cleared in v{toVersion}.</p>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        )}

        {showUpdates && data.updates.length > 0 && (
          <section className="vc-section" aria-labelledby="vc-updates-heading">
            <div className="vc-section-head">
              <h3 id="vc-updates-heading">
                <FileText size={19} aria-hidden="true" />
                Client updates
              </h3>
              <span className="vc-section-count">
                {count(data.updates.length, 'client update')}
              </span>
            </div>
            {data.updates.map((update, idx) => (
              <article className="panel vc-card" key={`${update.version}-${idx}`}>
                <div className="vc-card-head">
                  <div className="vc-badges">
                    <span className="vc-badge" data-tone="accent">Update · v{update.version}</span>
                    <span className="vc-badge" data-tone={update.change === 'added' ? 'valid' : 'neutral'}>
                      {update.change === 'added' ? 'Added' : 'Removed'}
                    </span>
                  </div>
                </div>
                <p className="vc-req-text whitespace-pre-wrap">{update.text}</p>
              </article>
            ))}
          </section>
        )}

        {showUnchangedOnly && data.unchangedQuestions.length > 0 && (
          <section className="vc-section" aria-labelledby="vc-unchanged-heading">
            <div className="vc-section-head">
              <h3 id="vc-unchanged-heading">
                <MessagesSquare size={19} aria-hidden="true" />
                Unchanged questions
              </h3>
              <span className="vc-section-count">
                {count(data.unchangedQuestions.length, 'question')} identical in v{fromVersion} and v{toVersion}
              </span>
            </div>
            {data.unchangedQuestions.map(entry => (
              <QuestionCard
                key={entry.key}
                entry={entry}
                fromVersion={fromVersion}
                toVersion={toVersion}
                fmtV={fmtV}
                formatName={formatName}
              />
            ))}
          </section>
        )}

        {activeFilter === 'all' && data.unchangedQuestions.length > 0 && (
          <details className="panel vc-unchanged">
            <summary>
              Unchanged questions ({data.unchangedQuestions.length})
            </summary>
            <div className="vc-unchanged-list">
              {data.unchangedQuestions.map(entry => (
                <QuestionCard
                  key={entry.key}
                  entry={entry}
                  fromVersion={fromVersion}
                  toVersion={toVersion}
                  fmtV={fmtV}
                  formatName={formatName}
                />
              ))}
            </div>
          </details>
        )}
      </>}
    </div>
  )
}
