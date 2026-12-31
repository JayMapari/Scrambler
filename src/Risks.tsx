import { useState } from 'react'
import { highlightVagueTerms, isSecurityRisk, securityCategories, type Question, type Review } from './model'
import { ArrowRight } from './icons'

type Impact = 'High' | 'Medium' | 'Low'
type RiskFilter = 'All' | 'Conflict' | 'Security' | 'Missing' | 'Ambiguous' | 'Excluded'

const labels = {
  Conflict: 'Potential conflict',
  Missing: 'Missing information',
  Ambiguous: 'Vague wording',
}

function questionSecurity(review: Review, question: Question): string[] {
  const texts = [question.prompt, review.items[question.item].text, review.items[question.item].source]
  if (question.related !== undefined) {
    texts.push(review.items[question.related].text, review.items[question.related].source)
  }
  return securityCategories(texts.join('\n'))
}

function impact(review: Review, question: Question): Impact {
  const constraint = [question.item, question.related].some(
    (id) => id !== undefined && review.items[id].category === 'Constraint',
  )
  const security = questionSecurity(review, question).length > 0
  return (question.type === 'Conflict' && constraint) || security ? 'High' : 'Medium'
}

function SourceQuote({ text, highlightVague }: { text: string; highlightVague: boolean }) {
  if (!highlightVague) return <blockquote className="whitespace-pre-wrap">{text}</blockquote>
  return (
    <blockquote className="whitespace-pre-wrap">
      {highlightVagueTerms(text).map((part, index) =>
        typeof part === 'string' ? part : <mark className="vague-term" key={index}>{part.term}</mark>,
      )}
    </blockquote>
  )
}

export function QuestionDetails({ review, question, evidenceId, headingLevel = 'h3' }: {
  review: Review; question: Question; evidenceId?: string; headingLevel?: 'h3' | 'h4'
}) {
  const { item, related, type, answer, prompt } = question
  const security = questionSecurity(review, question)
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <span className="badge" data-state={type === 'Conflict' ? 'Conflicting' : type === 'Ambiguous' ? 'Ambiguous' : undefined}>
          {labels[type]}
        </span>
        {security.length > 0 && (
          <span className="badge" data-state="Security">Security risk</span>
        )}
        <span className="muted text-sm">
          {answer
            ? `${question.acceptedBy ? 'Accepted' : 'Answered'} · ${impact(review, question)} impact (advisory)`
            : `Open · ${impact(review, question)} impact (advisory)`}
        </span>
      </div>
      {security.length > 0 && (
        <p className="muted text-sm mt-2">{security.join(' · ')}</p>
      )}
      {headingLevel === 'h4' ? (
        <h4 className="my-3">{prompt}</h4>
      ) : (
        <h3 className="my-3">{prompt}</h3>
      )}
      <div id={evidenceId} className={related === undefined ? '' : 'grid sm:grid-cols-2 gap-x-5'}>
        {[item, related].map((id, sourceIndex) =>
          id !== undefined && (
            <div key={id} className={related === undefined ? undefined : 'conflict-statement'}>
              {related !== undefined && (
                <small className="conflict-statement-label">Statement {sourceIndex + 1}</small>
              )}
              <SourceQuote text={review.items[id].source} highlightVague={type === 'Ambiguous'} />
            </div>
          ),
        )}
      </div>
    </>
  )
}

type Risk =
  | { impact: Impact; kind: 'Conflict' | 'Missing' | 'Ambiguous'; security: string[]; question: Question; index: number }
  | { impact: Impact; kind: 'Excluded'; security: string[]; excluded: number }

export function Risks({
  review,
  answer,
  reviewScope,
}: {
  review: Review
  answer: (index: number) => void
  reviewScope: (id: number) => void
}) {
  const [filter, setFilter] = useState<RiskFilter>('All')
  const risks: Risk[] = []
  review.questions.forEach((question, index) => {
    if (!question.answer) {
      risks.push({
        impact: impact(review, question),
        kind: question.type,
        security: questionSecurity(review, question),
        question,
        index,
      })
    }
  })
  review.items.forEach((item, id) => {
    if (item.status === 'Excluded') {
      risks.push({ impact: 'Low', kind: 'Excluded', security: [], excluded: id })
    }
  })
  const securityRequirements = review.items
    .map((item, id) => {
      const linked = review.questions.filter((q) => q.item === id || q.related === id)
      return { item, id, categories: isSecurityRisk(item, linked) }
    })
    .filter(({ categories }) => categories.length > 0)
  const securityQuestionCount = risks.filter((r) => r.security.length > 0).length
  const counts: Record<RiskFilter, number> = {
    All: risks.length,
    Conflict: risks.filter((r) => r.kind === 'Conflict').length,
    Security: securityQuestionCount + securityRequirements.length,
    Missing: risks.filter((r) => r.kind === 'Missing').length,
    Ambiguous: risks.filter((r) => r.kind === 'Ambiguous').length,
    Excluded: risks.filter((r) => r.kind === 'Excluded').length,
  }
  const visible =
    filter === 'All'
      ? risks
      : filter === 'Security'
        ? risks.filter((risk) => risk.security.length > 0)
        : risks.filter((risk) => risk.kind === filter)
  const showSecuritySection =
    (filter === 'All' || filter === 'Security') && securityRequirements.length > 0

  const resolved = review.questions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => Boolean(question.answer))

  const filterChips: { value: RiskFilter; label: string }[] = [
    { value: 'All', label: 'All open' },
    { value: 'Conflict', label: 'Conflicts' },
    { value: 'Security', label: 'Security risks' },
    { value: 'Missing', label: 'Missing details' },
    { value: 'Ambiguous', label: 'Vague wording' },
    { value: 'Excluded', label: 'Exclusions' },
  ]

  return (
    <section aria-labelledby="risk-title">
      <h2 id="risk-title">Delivery risks</h2>
      <p className="muted mt-2">
        Impact is advisory. Conflicts involving a constraint and security-sensitive questions rank
        high. Other open questions rank medium. Exclusions rank low because they already define a
        scope boundary.
      </p>
      {(risks.length > 0 || securityRequirements.length > 0) && (
        <div className="risk-filters flex flex-wrap gap-2 mt-4" role="group" aria-label="Filter delivery risks">
          {filterChips.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              className={'btn small risk-chip' + (filter === value ? ' active' : '')}
              aria-pressed={filter === value}
              disabled={value !== 'All' && counts[value] === 0}
              onClick={() => setFilter(value)}
            >
              {label} · {counts[value]}
            </button>
          ))}
        </div>
      )}
      {!visible.length && !showSecuritySection && (
        <p className="panel mt-5">No open questions, security risks or exclusions.</p>
      )}
      {showSecuritySection && (
        <section className="risk-group" aria-labelledby="security-risks-title">
          <h3 id="security-risks-title" className="my-5" data-impact="Security">
            Potential security risks · {securityRequirements.length}
          </h3>
          {securityRequirements.map(({ item, id, categories }) => (
            <article key={'security-' + id} className="panel mb-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="badge" data-state="Security">Security risk</span>
                <span className="badge" data-state={item.status}>{item.status}</span>
                <span className="muted text-sm">{categories.join(' · ')}</span>
              </div>
              <p className="whitespace-pre-wrap mt-3">{item.text}</p>
              {item.source && item.source !== item.text && (
                <blockquote className="whitespace-pre-wrap">{item.source}</blockquote>
              )}
              <button className="link mt-3" onClick={() => reviewScope(id)}>
                Review requirement <ArrowRight aria-hidden="true" size={16} />
              </button>
            </article>
          ))}
        </section>
      )}
      {(['High', 'Medium', 'Low'] as const).map((level) => {
        const group = visible.filter((risk) => risk.impact === level)
        if (!group.length) return null
        return (
          <section className="risk-group" key={level}>
            <h3 className="my-5" data-impact={level}>
              {level} impact · {group.length}
            </h3>
            {group.map((risk) => {
              if ('question' in risk) {
                return (
                  <article key={risk.index} className="panel mb-4">
                    <QuestionDetails review={review} question={risk.question} headingLevel="h4" />
                    <button className="link mt-3" onClick={() => answer(risk.index)}>
                      Answer question <ArrowRight aria-hidden="true" size={16} />
                    </button>
                  </article>
                )
              }
              const item = review.items[risk.excluded]
              return (
                <article className="panel mb-4" key={'excluded-' + risk.excluded}>
                  <span className="badge" data-state="Excluded">Excluded</span>
                  <p className="whitespace-pre-wrap">{item.text}</p>
                  {item.source && item.source !== item.text && (
                    <blockquote>{item.source}</blockquote>
                  )}
                  {!item.source && <small className="muted block">From suggestion</small>}
                  <button className="link mt-3" onClick={() => reviewScope(risk.excluded)}>
                    Review exclusion <ArrowRight aria-hidden="true" size={16} />
                  </button>
                </article>
              )
            })}
          </section>
        )
      })}
      {resolved.length > 0 && (
        <details className="resolved-questions">
          <summary>Answered questions · {resolved.length}</summary>
          <div className="resolved-questions-list">
            {resolved.map(({ question, index }) => (
              <article className="resolved-question" key={index}>
                <QuestionDetails review={review} question={question} headingLevel="h4" />
                <p className="answer mt-3">{question.answer}</p>
                <button className="link mt-3" onClick={() => answer(index)}>Review answer</button>
              </article>
            ))}
          </div>
        </details>
      )}
    </section>
  )
}
