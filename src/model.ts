export type Status =
  | 'Needs review'
  | 'Ambiguous'
  | 'Conflicting'
  | 'Excluded'
  | 'Confirmed'
  | 'Unmentioned'
  | 'Assumed'
export interface Item {
  source: string
  text: string
  category: string
  status: Status
  criterion?: { text: string; status: 'Proposed' | 'Approved' | 'Rejected' }
}
export interface Question {
  item: number
  prompt: string
  related?: number
  answer?: string
  type: 'Conflict' | 'Missing' | 'Ambiguous'
  followUp?: string
  parent?: number
  askedBy?: string
  askedVersion?: number
  answeredBy?: string
  answeredVersion?: number
  acceptedBy?: string
  acceptedVersion?: number
  generated?: boolean
  assessment?: { result: 'Valid' | 'Missing' | 'Ambiguous' | 'Conflict'; reason: string; version: number }
}
export interface Review {
  items: Item[]
  questions: Question[]
}

export function needsClarification(q: Question) {
  return !!q.assessment && q.assessment.result !== 'Valid'
}

// Explicit, unambiguous client statements appear in Confirmed right away so
// developers see committed scope immediately while open questions and criteria
// remain tracked separately. AI drafts still cannot emit status: "Confirmed".
export function effectiveStatus(item: Item): Status {
  if (item.status === 'Confirmed') return 'Confirmed'
  if (item.status === 'Needs review' && item.source.trim().length > 0) return 'Confirmed'
  return item.status
}
export interface Revision extends Review {
  updates?: { version: number; text: string }[]
  actor: string
  time: string
  change: string
  before: string
  after: string
}
export interface Project {
  id: string
  name: string
  source: string
  history: Revision[]
}
export const example = {
  name: 'Online store',
  source:
    'We need a modern online store with a product catalog. Guests can browse products without signing in. The site must load fast. No online payments. Launch on May 1. Product photos arrive May 8.',
}

// A fixed walkthrough, never used to analyze user input.
export const exampleReview: Review = {
  items: ([
    { text: 'We need a modern online store with a product catalog.', category: 'Non-functional', status: 'Ambiguous' },
    { text: 'Guests can browse products without signing in.', category: 'Functional', status: 'Needs review' },
    { text: 'The site must load fast.', category: 'Non-functional', status: 'Ambiguous' },
    { text: 'No online payments.', category: 'Functional', status: 'Excluded' },
    { text: 'Launch on May 1.', category: 'Constraint', status: 'Conflicting' },
    { text: 'Product photos arrive May 8.', category: 'Constraint', status: 'Conflicting' },
    { text: 'Product reviews', category: 'Functional', status: 'Unmentioned' },
    { text: 'Wishlists', category: 'Functional', status: 'Unmentioned' },
  ] satisfies Omit<Item, 'source'>[]).map(({ text, category, status }) => ({
    text, category, status, source: status === 'Unmentioned' ? '' : text,
  })),
  questions: [
    { item: 4, related: 5, type: 'Conflict', prompt: 'A dependency may arrive after launch. Which date or deliverable should change?' },
    { item: 0, type: 'Ambiguous', prompt: 'What specific result would show that this is “modern”?' },
    { item: 2, type: 'Ambiguous', prompt: 'What response time and test conditions would count as “fast”?' },
  ],
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function formatActor(
  actor: string | undefined,
  names?: Record<string, string>,
  currentSubject?: string,
  currentName?: string,
): string {
  if (!actor) return ''
  if (names?.[actor]) return names[actor]
  if (currentName && currentSubject && actor === currentSubject) return currentName
  if (UUID_PATTERN.test(actor)) return 'Team member'
  return actor
}

export function createProject(name: string, source: string, actor: string, draft: Review): Project {
  return {
    name,
    source,
    id: crypto.randomUUID(),
    history: [
      {
        ...structuredClone(draft),
        actor,
        time: new Date().toISOString(),
        change: 'Created project',
        before: '',
        after: source,
      },
    ],
  }
}

const NON_YES_NO_START = /^(?:what|which|how|who|whom|whose|where|when|why|describe|list|specify|explain|define|name|give|tell|outline|provide)\b/i

export function isYesNoQuestion(q: Question): boolean {
  if (!q.followUp) return false
  const prompt = q.prompt.trim().replace(/^["'“(]+/, '')
  if (NON_YES_NO_START.test(prompt)) return false
  if (/,\s*or\b/i.test(prompt)) return false
  return true
}

export function respond(review: Review, index: number, answer: string, actor?: string, version?: number) {
  const q = review.questions[index]
  const response = answer.trim()
  if (!q || q.answer?.trim() || !response) return
  const yesNo = isYesNoQuestion(q)
  if (yesNo && !/^(yes|no)$/i.test(response)) return
  q.answer = response
  if (actor && version) Object.assign(q, { answeredBy: actor, answeredVersion: version })
  if (yesNo && /^yes$/i.test(response) && q.followUp) {
    for (const other of review.questions) {
      if (other.parent !== undefined && other.parent > index) other.parent++
    }
    review.questions.splice(index + 1, 0, {
      item: q.item, type: 'Missing', prompt: q.followUp, parent: index, askedVersion: version,
    })
  }
  refreshScope(review, q, response)
}

function refreshScope(review: Review, q: Question, response?: string) {
  for (const id of [q.item, q.related]) {
    if (id === undefined) continue
    const item = review.items[id]
    if (response) item.text += '\n' + q.prompt + '\n' + response
    if (item.status === 'Excluded') continue
    delete item.criterion
    const open = review.questions.filter((question) => isOpenFor(question, id))
    if (open.some((question) => question.type === 'Conflict')) item.status = 'Conflicting'
    else if (open.some((question) => question.type === 'Ambiguous')) item.status = 'Ambiguous'
    else item.status = 'Needs review'
  }
}

export function canAsk(review: Review, item: number, related?: number) {
  return [item, related].every(id => id === undefined || (review.items[id] &&
    !['Excluded', 'Assumed', 'Unmentioned'].includes(review.items[id].status)))
}

export function addQuestion(review: Review, item: number, prompt: string, actor: string, version: number, parent?: number) {
  const prior = parent === undefined ? undefined : review.questions[parent]
  const text = prompt.trim()
  if (!text || text.length > 1000 || !canAsk(review, item, prior?.related) ||
      (parent !== undefined && (!prior?.answer || prior.item !== item)) ||
      review.questions.some(q => !q.answer && q.item === item && q.prompt.trim().toLowerCase() === text.toLowerCase()))
    throw new Error('Enter a new question for an active requirement.')
  const q: Question = {
    item, prompt: text, parent, related: prior?.related, type: prior?.type ?? 'Missing',
    askedBy: actor, askedVersion: version,
  }
  review.questions.push(q)
  refreshScope(review, q)
}

// Suggestions are editable drafts. Only a posted question changes the scope.
export function suggestFollowUp(q: Question) {
  const answer = q.answer?.trim() ?? ''
  const vague = highlightVagueTerms(answer).find(part => typeof part !== 'string')
  if (vague) return `What measurable target would show that “${vague.term}” has been achieved, and under what conditions?`
  if (q.type === 'Conflict') return 'Which parts of the two original requirements still apply, and what should the team change?'
  if (/\b(deadline|launch|date|when|schedule)\b/i.test(q.prompt))
    return 'What must be ready by that date, and what can be delivered later?'
  if (q.type === 'Ambiguous') return 'Can you give one example that meets this requirement and one that fails it?'
  return 'How should the team verify this in practice, including exceptions?'
}

export interface TextSegment {
  kind: 'text' | 'qa'
  text?: string
  question?: string
  answer?: string
}

export function splitClarifiedText(value: string, questions: Question[] = []): TextSegment[] {
  const answered = questions
    .filter((q): q is Question & { answer: string } => !!q.prompt && !!q.answer?.trim())
    .sort((a, b) => b.prompt.length - a.prompt.length)
  if (!answered.length) return [{ kind: 'text', text: value }]

  const segments: TextSegment[] = []
  let cursor = 0
  let plainStart = 0

  const flushPlain = (end: number) => {
    const chunk = value.slice(plainStart, end).replace(/^\n+|\n+$/g, '')
    if (chunk) segments.push({ kind: 'text', text: chunk })
  }

  while (cursor < value.length) {
    const atLineStart = cursor === 0 || value[cursor - 1] === '\n'
    let matched: { question: string; answer: string; end: number } | undefined
    if (atLineStart) {
      for (const q of answered) {
        const answer = q.answer.trim()
        for (const sep of ['\n', ' ']) {
          const candidate = q.prompt + sep + answer
          if (value.startsWith(candidate, cursor)) {
            const end = cursor + candidate.length
            if (end === value.length || value[end] === '\n') {
              matched = { question: q.prompt, answer, end }
              break
            }
          }
        }
        if (matched) break
      }
    }
    if (matched) {
      flushPlain(cursor)
      segments.push({ kind: 'qa', question: matched.question, answer: matched.answer })
      cursor = matched.end
      if (value[cursor] === '\n') cursor += 1
      plainStart = cursor
    } else {
      const next = value.indexOf('\n', cursor)
      cursor = next === -1 ? value.length : next + 1
    }
  }
  flushPlain(value.length)
  return segments.length ? segments : [{ kind: 'text', text: value }]
}

function isOpenFor(q: Question, index: number) {
  return !q.answer?.trim() && (q.item === index || q.related === index)
}

export interface ProjectGroup {
  key: string
  name: string
  projects: Project[]
}

export function groupProjects(projects: Project[]): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>()
  for (const project of projects) {
    const key = project.name.trim().toLocaleLowerCase()
    const existing = groups.get(key)
    if (existing) {
      existing.projects.push(project)
    } else {
      groups.set(key, { key, name: project.name.trim(), projects: [project] })
    }
  }
  return Array.from(groups.values())
}

export function hasOpenQuestion(review: Review, index: number) {
  return review.questions.some((q) => isOpenFor(q, index))
}

const KNOWN_STATUSES = [
  'Approved', 'Rejected', 'Proposed', 'Confirmed', 'Excluded',
  'Needs review', 'Ambiguous', 'Conflicting', 'Unmentioned', 'Assumed',
]

export interface ProjectVersionGroup {
  number: number
  startIndex: number
  latestIndex: number
  indices: number[]
  isReviewed: boolean
  actionsCount: number
}

export function projectVersions(history: Revision[]): ProjectVersionGroup[] {
  const groups: ProjectVersionGroup[] = []
  history.forEach((entry, index) => {
    if (index === 0 || entry.change === 'Requirements reviewed') {
      groups.push({
        number: groups.length + 1,
        startIndex: index,
        latestIndex: index,
        indices: [index],
        isReviewed: entry.change === 'Requirements reviewed',
        actionsCount: 0,
      })
    } else {
      const current = groups[groups.length - 1]
      current.latestIndex = index
      current.indices.push(index)
      current.actionsCount = current.indices.length - 1
    }
  })
  return groups
}

export function versionNumberForIndex(history: Revision[], index: number): number {
  const groups = projectVersions(history)
  const match = groups.find(g => index >= g.startIndex && index <= g.latestIndex)
  return match?.number ?? Math.max(1, groups.length)
}

export function historyStatus(entry: Revision, index: number): string {
  if (index === 0) return 'Initial draft'
  if (entry.change.startsWith('Undo: ')) return 'Undone'
  if (entry.change.startsWith('Answered: ')) return 'Answered'
  if (entry.change.startsWith('Accepted answer: ') || /^Accepted \d+ answer/.test(entry.change)) return 'Accepted'
  if (/^Confirmed \d+ requirement/.test(entry.change)) return 'Confirmed'
  if (entry.change === 'Requirements reviewed') return 'Reviewed'
  if (/^(Follow-up: |Question for requirement )/.test(entry.change)) return 'Asked'
  const matched = KNOWN_STATUSES.find((status) => entry.after.startsWith(status + ' · '))
  return matched ?? 'Updated'
}

export function criterionDecision(project: Project, id: number): {
  status: 'Proposed' | 'Approved' | 'Rejected'
  actor: string
  time: string
} | undefined {
  const latest = project.history.at(-1)?.items[id]?.criterion
  if (!latest) return undefined
  for (let i = project.history.length - 1; i >= 0; i--) {
    const entry = project.history[i]
    const current = entry.items[id]?.criterion
    const previous = i > 0 ? project.history[i - 1].items[id]?.criterion : undefined
    if (
      current &&
      (!previous || previous.status !== current.status || previous.text !== current.text)
    ) {
      return { status: latest.status, actor: entry.actor, time: entry.time }
    }
  }
  const fallback = project.history.at(-1)!
  return { status: latest.status, actor: fallback.actor, time: fallback.time }
}

export type AnswerValidationStatus = 'valid' | 'invalid' | 'pending-ai' | 'unanswered'

export type QuestionComparisonStatus =
  | 'added'
  | 'removed'
  | 'answered'
  | 'assessed'
  | 'accepted'
  | 'reopened'
  | 'updated'
  | 'unchanged'

export interface QuestionComparisonEntry {
  key: string
  fromIndex?: number
  toIndex?: number
  displayIndex: number
  change: QuestionComparisonStatus
  changed: boolean
  type: Question['type']
  prompt: string
  itemIndex: number
  relatedIndex?: number
  parentNumber?: number
  parentPrompt?: string
  sources: { index: number; text: string }[]
  askedBy: string
  askedByKind: 'ai' | 'human'
  askedVersion?: number
  before?: Question
  after?: Question
  validation: AnswerValidationStatus
}

export interface RequirementComparisonEntry {
  index: number
  change: 'added' | 'removed' | 'modified'
  before?: Item
  after?: Item
  statusChanged: boolean
  textChanged: boolean
  categoryChanged: boolean
}

export interface CriterionComparisonEntry {
  index: number
  change: 'added' | 'removed' | 'modified'
  requirementText: string
  before?: NonNullable<Item['criterion']>
  after?: NonNullable<Item['criterion']>
  statusChanged: boolean
  textChanged: boolean
}

export interface ClientUpdateComparisonEntry {
  version: number
  text: string
  change: 'added' | 'removed'
}

export interface VersionComparisonSummary {
  totalChanges: number
  changedQuestions: number
  unchangedQuestions: number
  answeredChanges: number
  reopenedAnswers: number
  addedQuestions: number
  removedQuestions: number
  validAnswers: number
  invalidAnswers: number
  pendingAiAnswers: number
  acceptedAnswers: number
  openQuestions: number
  requirementsChanged: number
  criteriaChanged: number
  updatesChanged: number
}

export interface VersionComparisonData {
  questions: QuestionComparisonEntry[]
  unchangedQuestions: QuestionComparisonEntry[]
  requirements: RequirementComparisonEntry[]
  criteria: CriterionComparisonEntry[]
  updates: ClientUpdateComparisonEntry[]
  summary: VersionComparisonSummary
}

function questionOrigin(q: Question): { askedBy: string; askedByKind: 'ai' | 'human' } {
  if (q.generated) return { askedBy: 'AI review agent', askedByKind: 'ai' }
  if (q.askedBy) return { askedBy: q.askedBy, askedByKind: 'human' }
  if (q.parent !== undefined) return { askedBy: 'AI analysis (follow-up)', askedByKind: 'ai' }
  return { askedBy: 'AI analysis', askedByKind: 'ai' }
}

function answerValidation(q: Question): AnswerValidationStatus {
  if (!q.answer?.trim()) return 'unanswered'
  if (!q.assessment) return 'pending-ai'
  return q.assessment.result === 'Valid' ? 'valid' : 'invalid'
}

function hasQuestionChanged(a: Question, b: Question): boolean {
  return (a.answer?.trim() ?? '') !== (b.answer?.trim() ?? '') ||
    (a.answeredBy ?? '') !== (b.answeredBy ?? '') ||
    a.answeredVersion !== b.answeredVersion ||
    (a.acceptedBy ?? '') !== (b.acceptedBy ?? '') ||
    a.acceptedVersion !== b.acceptedVersion ||
    a.assessment?.result !== b.assessment?.result ||
    (a.assessment?.reason?.trim() ?? '') !== (b.assessment?.reason?.trim() ?? '') ||
    a.assessment?.version !== b.assessment?.version ||
    Boolean(a.generated) !== Boolean(b.generated) ||
    (a.askedBy ?? '') !== (b.askedBy ?? '') ||
    a.askedVersion !== b.askedVersion
}

function classifyQuestionChange(a: Question, b: Question): QuestionComparisonStatus {
  if (!hasQuestionChanged(a, b)) return 'unchanged'
  if (!a.answer?.trim() && b.answer?.trim()) return 'answered'
  if (a.acceptedBy && !b.acceptedBy && needsClarification(b)) return 'reopened'
  if (!a.acceptedBy && b.acceptedBy) return 'accepted'
  if (
    a.assessment?.result !== b.assessment?.result ||
    (a.assessment?.reason?.trim() ?? '') !== (b.assessment?.reason?.trim() ?? '') ||
    a.assessment?.version !== b.assessment?.version
  ) return 'assessed'
  return 'updated'
}

function questionSources(q: Question, primary: Revision, fallback?: Revision): { index: number; text: string }[] {
  const result: { index: number; text: string }[] = []
  for (const id of [q.item, q.related]) {
    if (id === undefined) continue
    const item = primary.items[id] ?? fallback?.items[id]
    if (!item) continue
    const revision = primary.items[id] ? primary : fallback!
    const text = item.source?.trim() || requirementText(item, revision.questions)
    result.push({ index: id, text })
  }
  return result
}

export function buildVersionComparison(
  project: Project,
  fromIndex: number,
  toIndex: number,
): VersionComparisonData {
  const from = project.history[fromIndex]
  const to = project.history[toIndex]
  if (!from || !to || fromIndex === toIndex) {
    return {
      questions: [],
      unchangedQuestions: [],
      requirements: [],
      criteria: [],
      updates: [],
      summary: {
        totalChanges: 0,
        changedQuestions: 0,
        unchangedQuestions: 0,
        answeredChanges: 0,
        reopenedAnswers: 0,
        addedQuestions: 0,
        removedQuestions: 0,
        validAnswers: 0,
        invalidAnswers: 0,
        pendingAiAnswers: 0,
        acceptedAnswers: 0,
        openQuestions: 0,
        requirementsChanged: 0,
        criteriaChanged: 0,
        updatesChanged: 0,
      },
    }
  }

  const requirements: RequirementComparisonEntry[] = []
  const criteria: CriterionComparisonEntry[] = []
  const maxItems = Math.max(from.items.length, to.items.length)
  for (let i = 0; i < maxItems; i++) {
    const a = from.items[i]
    const b = to.items[i]
    if (!a && b) {
      requirements.push({
        index: i, change: 'added', after: b,
        statusChanged: true, textChanged: true, categoryChanged: true,
      })
    } else if (a && !b) {
      requirements.push({
        index: i, change: 'removed', before: a,
        statusChanged: true, textChanged: true, categoryChanged: true,
      })
    } else if (a && b && (a.status !== b.status || a.text !== b.text || a.category !== b.category)) {
      requirements.push({
        index: i, change: 'modified', before: a, after: b,
        statusChanged: a.status !== b.status,
        textChanged: a.text !== b.text,
        categoryChanged: a.category !== b.category,
      })
    }
    const ca = a?.criterion
    const cb = b?.criterion
    const reqItem = b ?? a
    const reqRev = b ? to : from
    const reqText = reqItem ? requirementText(reqItem, reqRev.questions) : ''
    if (!ca && cb) {
      criteria.push({
        index: i, change: 'added', requirementText: reqText, after: cb,
        statusChanged: true, textChanged: true,
      })
    } else if (ca && !cb) {
      criteria.push({
        index: i, change: 'removed', requirementText: reqText, before: ca,
        statusChanged: true, textChanged: true,
      })
    } else if (ca && cb && (ca.status !== cb.status || ca.text !== cb.text)) {
      criteria.push({
        index: i, change: 'modified', requirementText: reqText, before: ca, after: cb,
        statusChanged: ca.status !== cb.status,
        textChanged: ca.text !== cb.text,
      })
    }
  }

  // An inserted follow-up shifts later question indexes, so align by identity fields.
  const questionKey = (q: Question) => JSON.stringify([q.item, q.related, q.type, q.prompt])
  const prior = new Map<string, number[]>()
  from.questions.forEach((q, i) => {
    const key = questionKey(q)
    if (!prior.has(key)) prior.set(key, [])
    prior.get(key)!.push(i)
  })

  const questions: QuestionComparisonEntry[] = []
  const unchangedQuestions: QuestionComparisonEntry[] = []

  to.questions.forEach((b, i) => {
    const key = questionKey(b)
    const matchedFrom = prior.get(key)?.shift()
    const a = matchedFrom === undefined ? undefined : from.questions[matchedFrom]
    const change: QuestionComparisonStatus = a ? classifyQuestionChange(a, b) : 'added'
    const changed = change !== 'unchanged'
    const origin = questionOrigin(b)
    const parent = b.parent !== undefined ? to.questions[b.parent] : undefined
    const entry: QuestionComparisonEntry = {
      key: `${key}#to-${i}`,
      fromIndex: matchedFrom,
      toIndex: i,
      displayIndex: i + 1,
      change,
      changed,
      type: b.type,
      prompt: b.prompt,
      itemIndex: b.item,
      relatedIndex: b.related,
      parentNumber: b.parent === undefined ? undefined : b.parent + 1,
      parentPrompt: parent?.prompt,
      sources: questionSources(b, to, from),
      askedBy: origin.askedBy,
      askedByKind: origin.askedByKind,
      askedVersion: b.askedVersion ?? a?.askedVersion,
      before: a,
      after: b,
      validation: answerValidation(b),
    }
    if (changed) questions.push(entry)
    else unchangedQuestions.push(entry)
  })

  for (const [key, indices] of prior.entries()) {
    for (const i of indices) {
      const a = from.questions[i]
      const origin = questionOrigin(a)
      const parent = a.parent !== undefined ? from.questions[a.parent] : undefined
      questions.push({
        key: `${key}#from-${i}`,
        fromIndex: i,
        displayIndex: i + 1,
        change: 'removed',
        changed: true,
        type: a.type,
        prompt: a.prompt,
        itemIndex: a.item,
        relatedIndex: a.related,
        parentNumber: a.parent === undefined ? undefined : a.parent + 1,
        parentPrompt: parent?.prompt,
        sources: questionSources(a, from, to),
        askedBy: origin.askedBy,
        askedByKind: origin.askedByKind,
        askedVersion: a.askedVersion,
        before: a,
        validation: answerValidation(a),
      })
    }
  }

  const updateKey = (u: { version: number; text: string }) => JSON.stringify([u.version, u.text])
  const priorUpdates = new Map<string, number>()
  for (const u of from.updates ?? []) {
    const key = updateKey(u)
    priorUpdates.set(key, (priorUpdates.get(key) ?? 0) + 1)
  }
  const updates: ClientUpdateComparisonEntry[] = []
  for (const u of to.updates ?? []) {
    const key = updateKey(u)
    const remaining = priorUpdates.get(key) ?? 0
    if (remaining > 0) priorUpdates.set(key, remaining - 1)
    else updates.push({ version: u.version, text: u.text, change: 'added' })
  }
  for (const u of from.updates ?? []) {
    const key = updateKey(u)
    const remaining = priorUpdates.get(key) ?? 0
    if (remaining > 0) {
      priorUpdates.set(key, remaining - 1)
      updates.push({ version: u.version, text: u.text, change: 'removed' })
    }
  }

  const summary: VersionComparisonSummary = {
    totalChanges: questions.length + requirements.length + criteria.length + updates.length,
    changedQuestions: questions.length,
    unchangedQuestions: unchangedQuestions.length,
    answeredChanges: questions.filter(q => q.after?.answer?.trim() && !q.before?.answer?.trim()).length,
    reopenedAnswers: questions.filter(q => q.change === 'reopened').length,
    addedQuestions: questions.filter(q => q.change === 'added').length,
    removedQuestions: questions.filter(q => q.change === 'removed').length,
    validAnswers: to.questions.filter(q => q.answer?.trim() && q.assessment?.result === 'Valid').length,
    invalidAnswers: to.questions.filter(q => q.answer?.trim() && needsClarification(q)).length,
    pendingAiAnswers: to.questions.filter(q => q.answer?.trim() && !q.assessment).length,
    acceptedAnswers: to.questions.filter(q => !!q.acceptedBy).length,
    openQuestions: to.questions.filter(q => !q.answer?.trim()).length,
    requirementsChanged: requirements.length,
    criteriaChanged: criteria.length,
    updatesChanged: updates.length,
  }

  return { questions, unchangedQuestions, requirements, criteria, updates, summary }
}

export interface VersionDiffEntry {
  kind: 'Requirement' | 'Criterion' | 'Question'
  label: string
  before?: string
  after?: string
}

export function compareVersions(
  project: Project,
  fromIndex: number,
  toIndex: number,
): VersionDiffEntry[] {
  const from = project.history[fromIndex]
  const to = project.history[toIndex]
  if (!from || !to || fromIndex === toIndex) return []
  const changes: VersionDiffEntry[] = []
  const maxItems = Math.max(from.items.length, to.items.length)
  for (let i = 0; i < maxItems; i++) {
    const a = from.items[i]
    const b = to.items[i]
    if (!a && b) {
      changes.push({ kind: 'Requirement', label: `Requirement ${i + 1} added`, after: `${b.status} · ${b.text}` })
    } else if (a && !b) {
      changes.push({ kind: 'Requirement', label: `Requirement ${i + 1} removed`, before: `${a.status} · ${a.text}` })
    } else if (a && b && (a.status !== b.status || a.text !== b.text)) {
      changes.push({
        kind: 'Requirement',
        label: `Requirement ${i + 1}`,
        before: `${a.status} · ${a.text}`,
        after: `${b.status} · ${b.text}`,
      })
    }
    const ca = a?.criterion
    const cb = b?.criterion
    if (!ca && cb) {
      changes.push({ kind: 'Criterion', label: `Criterion ${i + 1} created`, after: `${cb.status} · ${cb.text}` })
    } else if (ca && !cb) {
      changes.push({ kind: 'Criterion', label: `Criterion ${i + 1} cleared`, before: `${ca.status} · ${ca.text}` })
    } else if (ca && cb && (ca.status !== cb.status || ca.text !== cb.text)) {
      changes.push({
        kind: 'Criterion',
        label: `Criterion ${i + 1}`,
        before: `${ca.status} · ${ca.text}`,
        after: `${cb.status} · ${cb.text}`,
      })
    }
  }
  // An inserted follow-up shifts the positions of otherwise unchanged questions.
  const questionKey = (q: Question) => JSON.stringify([q.item, q.related, q.type, q.prompt])
  const prior = new Map<string, number[]>()
  from.questions.forEach((q, i) => {
    const key = questionKey(q)
    if (!prior.has(key)) prior.set(key, [])
    prior.get(key)!.push(i)
  })
  const formatQuestion = (q: Question) => q.answer?.trim()
    ? `${q.prompt}\nAnswer: ${q.answer.trim()}` + (q.acceptedBy ? '\nAccepted by ' + q.acceptedBy : '') +
      (q.assessment ? '\n' + q.assessment.result + ' · ' + q.assessment.reason : '') : q.prompt
  to.questions.forEach((b, i) => {
    const index = prior.get(questionKey(b))?.shift()
    if (index === undefined) {
      changes.push({ kind: 'Question', label: `Question ${i + 1} added`, after: formatQuestion(b) })
    } else if (formatQuestion(from.questions[index]) !== formatQuestion(b)) {
      changes.push({
        kind: 'Question',
        label: `Question ${i + 1}`,
        before: formatQuestion(from.questions[index]),
        after: formatQuestion(b),
      })
    }
  })
  for (const indices of prior.values()) {
    for (const i of indices) {
      changes.push({ kind: 'Question', label: `Question ${i + 1} removed`, before: formatQuestion(from.questions[i]) })
    }
  }
  return changes
}

export interface SecurityCategory {
  label: string
  pattern: RegExp
}

const SECURITY_CATEGORIES: SecurityCategory[] = [
  {
    label: 'Authentication & access',
    pattern: /\b(?:auth(?:enticat(?:ion|e|ed)|oriz(?:ation|e|ed))?|login|log\s*in|sign\s*in|sign\s*up|signup|register|registration|password(?:s)?|passkey(?:s)?|mfa|2fa|otp|sso|oauth|jwt|token(?:s)?|session(?:s)?|role(?:s)?|permission(?:s)?|access\s+control|admin(?:istrator)?(?:s)?|rbac)\b/i,
  },
  {
    label: 'Payments & billing',
    pattern: /\b(?:payment(?:s)?|checkout|credit\s*card(?:s)?|debit\s*card(?:s)?|card\s+detail(?:s)?|billing|bank(?:ing)?|refund(?:s)?|pci(?:[-\s]?dss)?|stripe|paypal|razorpay|upi|wallet(?:s)?|transaction(?:s)?)\b/i,
  },
  {
    label: 'Privacy & compliance',
    pattern: /\b(?:privacy|private|personal\s+data|pii|gdpr|hipaa|ccpa|compliance|consent|audit\s+log(?:s)?|data\s+retention|encrypt(?:ion|ed|ing)?|https|tls|ssl|secret(?:s)?|api\s*key(?:s)?|credential(?:s)?)\b/i,
  },
  {
    label: 'Security & attack surface',
    pattern: /\b(?:security|secure(?:ly)?|cyber|vulnerabilit(?:y|ies)|attack(?:s)?|breach(?:es)?|hack(?:er|ers|ing)?|injection|xss|csrf|rate\s*limit(?:ing|s)?|captcha|fraud|malware|file\s+upload(?:s)?|upload(?:s|ed|ing)?|webhook(?:s)?|third[-\s]?party)\b/i,
  },
]

export function securityCategories(text: string): string[] {
  return SECURITY_CATEGORIES
    .filter(({ pattern }) => pattern.test(text))
    .map(({ label }) => label)
}

export function isSecurityRisk(item: Item, linkedQuestions: Question[] = []): string[] {
  if (item.status === 'Excluded') return []
  const combined = [item.text, item.source, ...linkedQuestions.map((q) => q.prompt)].join('\n')
  return securityCategories(combined)
}

const VAGUE_TERMS = /\b(fast(?:er)?|quick(?:ly)?|instant(?:ly)?|easy|easily|simple|simply|modern|premium|attractive|professional|user-friendly|intuitive|scalable|smooth(?:ly)?|seamless(?:ly)?|efficient(?:ly)?|secure|reliable|flexible|robust|lightweight|responsive|lots of|many|large|small|soon|asap|real-time|high-quality|appropriate|adequate|reasonable|normal(?:ly)?|important|popular|minimal|better|good|great|best|nice)\b/gi

export function highlightVagueTerms(text: string): (string | { term: string })[] {
  const parts: (string | { term: string })[] = []
  let cursor = 0
  VAGUE_TERMS.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = VAGUE_TERMS.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index))
    parts.push({ term: match[0] })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts.length ? parts : [text]
}

const ATTACHMENT_HEADER = /^\[([^\[\]\r\n]+\.(?:pdf|png|jpe?g|webp))\]$/i

export function summarizeSource(source: string): string[] {
  const lines = source.split(/\r\n?|\n/)
  const typedLines: string[] = []
  const filenames: string[] = []
  let inAttachment = false
  for (const line of lines) {
    const match = line.trim().match(ATTACHMENT_HEADER)
    if (match) {
      filenames.push(match[1])
      inAttachment = true
      continue
    }
    if (!inAttachment) typedLines.push(line)
  }
  if (!filenames.length) return [source]
  const typed = typedLines.join('\n').trim()
  const result: string[] = []
  if (typed) result.push(typed)
  filenames.forEach((name, index) => {
    result.push(filenames.length > 1 ? `${index + 1}. ${name}` : name)
  })
  return result
}

function numbered(values: string[]) {
  return values.map((value, index) => `${index + 1}. ${value}`)
}

export function requirementText(item: Item, questions: Question[]) {
  // Answers have their own section. Avoid repeating the transcript in each linked requirement.
  const plain = splitClarifiedText(item.text, questions).filter(s => s.kind === 'text').map(s => s.text).join('\n')
  return plain.trim() || item.source || item.text
}

export function brief(project: Project, version: number) {
  const { items, questions } = project.history[version]
  const criteria = (status: string) =>
    items.filter((i) => i.criterion?.status === status).map((i) => i.criterion!.text)
  const byStatus = (status: Status) =>
    items.filter((i) => effectiveStatus(i) === status).map((i) => requirementText(i, questions))
  const sections: [string, string[]][] = [
    ['Confirmed requirements', byStatus('Confirmed')],
    ['Approved acceptance criteria', criteria('Approved')],
    ['Proposed criteria', criteria('Proposed')],
    ['Rejected criteria', criteria('Rejected')],
    ['Needs review', numbered(byStatus('Needs review'))],
    ['Ambiguous', numbered(byStatus('Ambiguous'))],
    ['Conflicting', numbered(byStatus('Conflicting'))],
    ['Open questions', numbered(questions.filter((q) => !q.answer?.trim()).map((q) => q.prompt))],
    ['Excluded from scope', byStatus('Excluded')],
    ['Unmentioned suggestions', byStatus('Unmentioned')],
    ['Unconfirmed assumptions', byStatus('Assumed')],
    [
      'Clarifications',
      numbered(questions.filter((q) => q.answer?.trim()).map((q) => q.prompt + '\n' + q.answer!.trim())),
    ],
    ['Source description', summarizeSource(project.source)],
  ]
  return sections.filter(([, values]) => values.length)
}
