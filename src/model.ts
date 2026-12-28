export type Status =
  | 'Needs review'
  | 'Ambiguous'
  | 'Conflicting'
  | 'Excluded'
  | 'Confirmed'
  | 'Unmentioned'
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

function dateOf(sentence: string) {
  const match = sentence.match(
    /\b(?:\d{4}-\d\d-\d\d|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}(?:,? \d{4})?)\b/i,
  )
  if (!match) return
  const date = Date.parse(match[0] + (/\d{4}/.test(match[0]) ? '' : ' 2000'))
  if (Number.isFinite(date)) return date
}

export function analyze(source: string): Review {
  const questions: Question[] = []
  const items: Item[] = source
    .split(/(?<=[.!?;])\s+|\n+|,\s+(?=(?:but |except |no |exclude ))|\s+but\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text, item) => {
      const excluded =
        /\b(no|without|exclude[ds]?|out of scope|don't|do not|not include[d]?|not required|won't)\b/i.test(
          text,
        ) && !/\bwithout (?:a |an )?(?:signing|logging|login|account|registration)/i.test(text)
      const vague = text.match(
        /\b(fast|easy|modern|simple|quick|intuitive|scalable|user[- ]friendly|responsive|soon|asap)\b/i,
      )?.[0]
      if (vague && !excluded)
        questions.push({
          item,
          type: 'Ambiguous',
          prompt: /fast|quick/i.test(vague)
            ? 'What response time and test conditions would count as “' + vague + '”?'
            : 'What specific result would show that this is “' + vague + '”?',
        })
      const quality =
        /\b(load|fast|performance|seconds|secure|security|accessible|availability|uptime|latency|scalable|modern|speed)\b/i.test(
          text,
        )
      return {
        text,
        source: text,
        status: excluded ? 'Excluded' : vague ? 'Ambiguous' : 'Needs review',
        category: quality
          ? 'Non-functional'
          : /\b(launch|deadline|deliver|arrive)\b/i.test(text)
            ? 'Constraint'
            : 'Functional',
      }
    })
  const launch = items.findIndex(
    (r) =>
      r.status !== 'Excluded' &&
      /\b(launch|live|deadline|release)\b/i.test(r.text) &&
      dateOf(r.text) !== undefined,
  )
  if (launch >= 0)
    items.forEach((r, i) => {
      if (
        i !== launch &&
        r.status !== 'Excluded' &&
        /arriv|deliver|photos|content|provide|ready/i.test(r.text) &&
        (dateOf(r.text) ?? -Infinity) > dateOf(items[launch].text)!
      ) {
        r.status = items[launch].status = 'Conflicting'
        questions.unshift({
          item: launch,
          related: i,
          type: 'Conflict',
          prompt: 'A dependency may arrive after launch. Which date or deliverable should change?',
        })
      }
    })
  const first = items.findIndex((r) => r.status !== 'Excluded')
  if (first >= 0) {
    if (!/users?|customers?|guests?|admins?|students?|visitors?|members?/i.test(source))
      questions.push({
        item: first,
        type: 'Missing',
        prompt: 'Who will use the first version, and what should they be able to do?',
      })
    if (!/deadline|launch|go live|release date|by \d/i.test(source))
      questions.push({
        item: first,
        type: 'Missing',
        prompt: 'Is there a fixed launch deadline?',
        followUp: 'What date is required, and what needs to be ready by then?',
      })
    if (/store|shop|product|e-?commerce|catalog/i.test(source)) {
      for (const suggestion of ['Product reviews', 'Wishlists']) {
        const mentioned =
          suggestion === 'Wishlists' ? /wish\s?list/i.test(source) : /review/i.test(source)
        if (mentioned) continue
        items.push({ text: suggestion, source: '', category: 'Functional', status: 'Unmentioned' })
      }
    }
  }
  return { items, questions }
}

export function createProject(name: string, source: string, actor: string): Project {
  return {
    name,
    source,
    id: crypto.randomUUID(),
    history: [
      {
        ...analyze(source),
        actor,
        time: new Date().toISOString(),
        change: 'Created project',
        before: '',
        after: source,
      },
    ],
  }
}

export function respond(review: Review, index: number, answer: string) {
  const q = review.questions[index]
  q.answer = answer
  if (q.followUp && answer === 'Yes')
    review.questions.splice(index + 1, 0, { item: q.item, type: 'Missing', prompt: q.followUp })
  for (const id of [q.item, q.related]) {
    if (id === undefined) continue
    const item = review.items[id]
    item.text += '\n' + q.prompt + ' ' + answer
    if (!hasOpenQuestion(review, id)) item.status = 'Needs review'
  }
}

export function hasOpenQuestion(review: Review, index: number) {
  return review.questions.some((q) => !q.answer && (q.item === index || q.related === index))
}

export function defaultCriterion(item: Item) {
  if (/browse products without signing in/i.test(item.text))
    return 'A guest can open a product page without signing in.'
  if (/catalog/i.test(item.text))
    return 'With three products in the catalog, opening the store lists all three products exactly once.'
  if (/wishlists/i.test(item.text))
    return 'Save one product to a wishlist, reload it, and verify that the product appears once.'
  if (/product reviews/i.test(item.text))
    return 'Submit one valid review and verify that it appears once on the correct product page.'
  return (
    'In one end-to-end check, verify the following result and record a pass or fail: ' + item.text
  )
}

export function brief(project: Project, version: number) {
  const { items, questions } = project.history[version]
  const criteria = (status: string) =>
    items.filter((i) => i.criterion?.status === status).map((i) => i.criterion!.text)
  const sections: [string, string[]][] = [
    ['Confirmed requirements', items.filter((i) => i.status === 'Confirmed').map((i) => i.text)],
    ['Approved acceptance criteria', criteria('Approved')],
    ['Proposed criteria', criteria('Proposed')],
    ['Rejected criteria', criteria('Rejected')],
    [
      'Awaiting review',
      items
        .filter((i) => !['Confirmed', 'Excluded', 'Unmentioned'].includes(i.status))
        .map((i) => i.status + ' · ' + i.text),
    ],
    ['Open questions', questions.filter((q) => !q.answer).map((q) => q.prompt)],
    ['Excluded from scope', items.filter((i) => i.status === 'Excluded').map((i) => i.text)],
    ['Unmentioned suggestions', items.filter((i) => i.status === 'Unmentioned').map((i) => i.text)],
    ['Clarifications', questions.filter((q) => q.answer).map((q) => q.prompt + ' ' + q.answer)],
    ['Source description', [project.source]],
  ]
  return sections.filter(([, values]) => values.length)
}
