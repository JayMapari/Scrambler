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
}
export interface Review {
  items: Item[]
  questions: Question[]
}
export interface Revision extends Review {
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

export function respond(review: Review, index: number, answer: string) {
  const q = review.questions[index]
  const response = answer.trim()
  if (!q || q.answer?.trim() || !response) return
  const yesNo = isYesNoQuestion(q)
  if (yesNo && !/^(yes|no)$/i.test(response)) return
  q.answer = response
  if (yesNo && /^yes$/i.test(response) && q.followUp)
    review.questions.splice(index + 1, 0, { item: q.item, type: 'Missing', prompt: q.followUp })
  for (const id of [q.item, q.related]) {
    if (id === undefined) continue
    const item = review.items[id]
    item.text += '\n' + q.prompt + '\n' + response
    delete item.criterion
    const open = review.questions.filter((question) => isOpenFor(question, id))
    if (open.some((question) => question.type === 'Conflict')) item.status = 'Conflicting'
    else if (open.some((question) => question.type === 'Ambiguous')) item.status = 'Ambiguous'
    else item.status = 'Needs review'
  }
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

export function historyStatus(entry: Revision, index: number): string {
  if (index === 0) return 'Initial draft'
  if (entry.change.startsWith('Undo: ')) return 'Undone'
  if (entry.change.startsWith('Answered: ')) return 'Answered'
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
  const maxQuestions = Math.max(from.questions.length, to.questions.length)
  const formatQuestion = (q: Question) => q.answer?.trim() ? `${q.prompt}\nAnswer: ${q.answer.trim()}` : q.prompt
  for (let i = 0; i < maxQuestions; i++) {
    const a = from.questions[i]
    const b = to.questions[i]
    if (!a && b) {
      changes.push({ kind: 'Question', label: `Question ${i + 1} added`, after: formatQuestion(b) })
    } else if (a && !b) {
      changes.push({ kind: 'Question', label: `Question ${i + 1} removed`, before: formatQuestion(a) })
    } else if (a && b && (a.prompt !== b.prompt || (a.answer ?? '') !== (b.answer ?? ''))) {
      changes.push({
        kind: 'Question',
        label: `Question ${i + 1}`,
        before: formatQuestion(a),
        after: formatQuestion(b),
      })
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

export function brief(project: Project, version: number) {
  const { items, questions } = project.history[version]
  const criteria = (status: string) =>
    items.filter((i) => i.criterion?.status === status).map((i) => i.criterion!.text)
  const byStatus = (status: Status) =>
    items.filter((i) => i.status === status).map((i) => i.text)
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
