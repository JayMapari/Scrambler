import test from 'node:test'
import assert from 'node:assert/strict'
import { ticketDraft, launchDraft } from './fixtures.ts'
import { isDraft } from '../src/analysis.ts'
import {
  brief,
  compareVersions,
  createProject,
  criterionDecision,
  groupProjects,
  hasOpenQuestion,
  highlightVagueTerms,
  historyStatus,
  isSecurityRisk,
  isYesNoQuestion,
  respond,
} from '../src/model.ts'

test('AT-03: keep the store request and the payment exclusion as exact excerpts', () => {
  const project = createProject('Shop', 'Build a store without online payments.', 'Sam', {
    items: [
      { text: 'Build a store', source: 'Build a store', category: 'Functional', status: 'Needs review' },
      { text: 'without online payments.', source: 'without online payments.', category: 'Functional', status: 'Excluded' },
    ],
    questions: [{ type: 'Missing', item: 0, prompt: 'Who uses it?' }],
  })
  const { items, questions } = project.history[0]
  assert.deepEqual(
    items.filter((i) => i.source).map((i) => [i.source, i.status]),
    [
      ['Build a store', 'Needs review'],
      ['without online payments.', 'Excluded'],
    ],
  )
  assert.ok(items.filter((i) => i.source).every((i) => i.text === i.source))
  assert.ok(questions.length > 0 && questions.every((q) => q.item === 0))
  const sections = Object.fromEntries(brief(project, 0))
  assert.deepEqual(sections['Excluded from scope'], ['without online payments.'])
  assert.deepEqual(sections['Needs review'], ['1. Build a store'])
})

test('AT-03/05: excluded spans cannot anchor questions in a Gemini draft', () => {
  const text = 'Guests need a fast store without signing in'
  const excluded = 'without online payments.'
  const source = text + ' and ' + excluded
  const items = [
    { text, source: text, category: 'Functional', status: 'Ambiguous' },
    { text: excluded, source: excluded, category: 'Functional', status: 'Excluded' },
  ]
  const questions = [{ type: 'Ambiguous', item: 0, prompt: 'How fast?' }]
  assert.ok(isDraft({ items, questions }, source))
  assert.ok(!isDraft({ items, questions: [...questions, { type: 'Missing', item: 1, prompt: 'When?' }] }, source))
})

test('project history owns an independent copy of the supplied draft', () => {
  const draft = ticketDraft()
  const source = draft.items[0].source
  const project = createProject('Tickets', source, 'Sam', draft)
  respond(draft, 0, 'Yes')
  assert.deepEqual(project.history[0].questions, ticketDraft().questions)
  assert.equal(project.history[0].items[0].text, source)
})

test('AT-06: ignore blank or invalid trigger answers and apply the first decision once', () => {
  const review = ticketDraft()
  const original = structuredClone(review)
  for (const answer of ['', '  \n ', 'Maybe']) respond(review, 0, answer)
  assert.deepEqual(review, original)
  assert.ok(hasOpenQuestion(review, 0))

  respond(review, 0, ' yes ')
  assert.equal(review.questions.length, 2)
  assert.equal(review.questions[1].prompt, original.questions[0].followUp)
  assert.equal(review.questions[1].item, 0)
  assert.ok(hasOpenQuestion(review, 0))
  const triggered = structuredClone(review)
  respond(review, 0, 'Yes')
  respond(review, 0, 'No')
  respond(review, 1, '   ')
  assert.deepEqual(review, triggered)
  respond(review, 1, '  May 1  ')
  assert.equal(review.questions[1].answer, 'May 1')
  assert.equal(hasOpenQuestion(review, 0), false)
  assert.equal(review.items[0].source, original.items[0].source)
  const resolved = structuredClone(review)
  respond(review, 1, 'May 8')
  assert.deepEqual(review, resolved)
})

test('follow-up insertion keeps answer identity and later questions in their original order', () => {
  const review = ticketDraft()
  review.questions.push({ item: 0, type: 'Missing', prompt: 'Who owns launch?' })
  const laterPrompt = review.questions[1].prompt
  respond(review, 0, ' YES ')

  assert.equal(review.questions[0].answer, 'YES')
  assert.equal(review.questions[1].prompt, review.questions[0].followUp)
  assert.equal(review.questions[2].prompt, laterPrompt)
  respond(review, 2, 'Operations')
  assert.equal(review.questions[2].answer, 'Operations')
})

test('AT-06: a negative answer stays final on retries', () => {
  const review = ticketDraft()
  respond(review, 0, 'No')
  const resolved = structuredClone(review)
  respond(review, 0, 'Yes')
  assert.deepEqual(review, resolved)
  assert.equal(review.questions.length, 1)
  assert.equal(hasOpenQuestion(review, 0), false)
})

test('open-ended and multi-option questions with followUp accept free-text answers', () => {
  const review = ticketDraft()
  review.questions = [
    {
      item: 0,
      type: 'Missing',
      prompt: 'What specific design style guidelines or branding elements should define the look?',
      followUp: 'Do you have a logo file?',
    },
    {
      item: 0,
      type: 'Missing',
      prompt: 'Do you want login with email, Google, or Apple?',
      followUp: 'Should login be mandatory?',
    },
    {
      item: 0,
      type: 'Missing',
      prompt: 'Do you need guest checkout?',
      followUp: 'Should guests track orders by email?',
    },
  ]
  assert.equal(isYesNoQuestion(review.questions[0]), false)
  assert.equal(isYesNoQuestion(review.questions[1]), false)
  assert.equal(isYesNoQuestion(review.questions[2]), true)

  respond(review, 0, 'Minimal dark UI with purple accents.')
  assert.equal(review.questions[0].answer, 'Minimal dark UI with purple accents.')
  assert.equal(review.questions.length, 3)

  respond(review, 1, 'Email and Google only.')
  assert.equal(review.questions[1].answer, 'Email and Google only.')
  assert.equal(review.questions.length, 3)
})

test('a clarification reopens a previously approved item only in the edited draft', () => {
  const project = createProject('Tickets', 'Users can print tickets.', 'Sam', ticketDraft())
  const previous = project.history[0]
  previous.items[0].status = 'Confirmed'
  previous.items[0].criterion = { text: 'Print a ticket', status: 'Approved' }
  const draft = structuredClone(previous)
  respond(draft, 0, 'Yes')
  assert.equal(draft.items[0].status, 'Needs review')
  assert.equal(draft.items[0].criterion, undefined)
  assert.equal(previous.items[0].criterion.status, 'Approved')
  assert.equal(previous.items[0].status, 'Confirmed')
})

test('blank and repeated conflict responses preserve both sources and the prior revision', () => {
  const project = createProject('Launch', 'Launch May 1. Photos arrive May 8.', 'Sam', launchDraft())
  const previous = structuredClone(project.history[0])
  const draft = structuredClone(previous)
  respond(draft, 0, '  ')
  assert.deepEqual(draft, previous)
  respond(draft, 0, 'Move launch to May 9')
  const answered = structuredClone(draft)
  respond(draft, 0, 'Move launch to May 9')
  assert.deepEqual(draft, answered)
  for (const id of [0, 1]) {
    assert.equal(draft.items[id].source, previous.items[id].source)
    assert.equal(draft.items[id].text.split('Move launch to May 9').length, 2)
  }
  assert.deepEqual(project.history[0], previous)
})

test('open conflicts take priority over ambiguity, then ordinary missing details', () => {
  const review = launchDraft()
  const text = 'Content arrives May 9.'
  review.items.push({ text, source: text, status: 'Conflicting', category: 'Constraint' })
  review.questions.push(
    { item: 0, related: 2, type: 'Conflict', prompt: 'When is content needed?' },
    { item: 0, type: 'Ambiguous', prompt: 'How soon?' },
    { item: 0, type: 'Missing', prompt: 'Who launches?' },
  )
  const original = review.items.map((i) => i.source)
  const answer = (type: string) => {
    const index = review.questions.findIndex((q) => q.type === type && !q.answer)
    assert.ok(index >= 0)
    respond(review, index, 'Use the revised schedule')
  }
  answer('Conflict')
  assert.equal(review.items[0].status, 'Conflicting')
  answer('Conflict')
  assert.equal(review.items[0].status, 'Ambiguous')
  answer('Ambiguous')
  assert.equal(review.items[0].status, 'Needs review')
  assert.ok(hasOpenQuestion(review, 0))
  assert.deepEqual(review.items.map((i) => i.source), original)
})

test('brief numbers review sections and questions and omits extracted PDF text', () => {
  const source =
    'Build an online store.\n\n[requirements_brief.pdf]\nLong extracted PDF body that should stay out of the brief.'
  const review = launchDraft()
  review.items.push(
    { text: 'Fast load', source: 'Fast load', status: 'Ambiguous', category: 'Non-functional' },
    { text: 'Modern UI', source: 'Modern UI', status: 'Needs review', category: 'Functional' },
  )
  review.questions = [
    { item: 0, related: 1, type: 'Conflict', prompt: 'Which date wins?' },
    { item: 2, type: 'Ambiguous', prompt: 'How fast is fast?' },
    { item: 3, type: 'Missing', prompt: 'Which theme?', answer: 'Dark mode' },
  ]
  const project = createProject('QuickCart', source, 'Jay', review)
  const sections = Object.fromEntries(brief(project, 0))
  assert.deepEqual(sections['Needs review'], ['1. Modern UI'])
  assert.deepEqual(sections['Ambiguous'], ['1. Fast load'])
  assert.deepEqual(sections['Conflicting'], [`1. ${review.items[0].text}`, `2. ${review.items[1].text}`])
  assert.deepEqual(sections['Open questions'], ['1. Which date wins?', '2. How fast is fast?'])
  assert.deepEqual(sections['Clarifications'], ['1. Which theme?\nDark mode'])
  assert.deepEqual(sections['Source description'], ['Build an online store.', 'requirements_brief.pdf'])
  assert.ok(!sections['Source description'].join(' ').includes('Long extracted PDF body'))
})

test('SRS helpers compute history status, criterion attribution, version diffs, and vague terms', () => {
  const project = createProject('Shop', 'The site must load fast and look modern.', 'Jay', {
    items: [
      {
        text: 'The site must load fast and look modern.',
        source: 'The site must load fast and look modern.',
        category: 'Non-functional',
        status: 'Ambiguous',
      },
    ],
    questions: [{ item: 0, type: 'Ambiguous', prompt: 'How fast should pages load?' }],
  })
  assert.equal(historyStatus(project.history[0], 0), 'Initial draft')

  const v2 = structuredClone(project.history[0])
  respond(v2, 0, 'Under 2 seconds on 4G.')
  project.history.push({ ...v2, actor: 'Jay', time: '2026-12-30T10:00:00Z', change: 'Answered: How fast should pages load?', before: 'Open', after: 'Under 2 seconds on 4G.' })
  assert.equal(historyStatus(project.history[1], 1), 'Answered')

  const v3 = structuredClone(project.history[1])
  v3.items[0].status = 'Confirmed'
  v3.items[0].criterion = { status: 'Proposed', text: 'P95 load time is under 2 seconds.' }
  project.history.push({ ...v3, actor: 'Jay', time: '2026-12-30T10:05:00Z', change: 'Updated requirement 1', before: 'Needs review', after: 'Confirmed · ...' })
  assert.equal(historyStatus(project.history[2], 2), 'Confirmed')

  const v4 = structuredClone(project.history[2])
  v4.items[0].criterion!.status = 'Approved'
  project.history.push({ ...v4, actor: 'Client', time: '2026-12-30T10:10:00Z', change: 'Criterion 1', before: 'Proposed · ...', after: 'Approved · P95 load time is under 2 seconds.' })
  assert.equal(historyStatus(project.history[3], 3), 'Approved')
  assert.deepEqual(criterionDecision(project, 0), {
    status: 'Approved',
    actor: 'Client',
    time: '2026-12-30T10:10:00Z',
  })

  const diffs = compareVersions(project, 0, 3)
  assert.ok(diffs.some((d) => d.kind === 'Requirement' && d.after?.startsWith('Confirmed · ')))
  assert.ok(diffs.some((d) => d.kind === 'Criterion' && d.after?.startsWith('Approved · ')))
  assert.ok(diffs.some((d) => d.kind === 'Question' && d.after?.includes('Under 2 seconds on 4G.')))

  const parts = highlightVagueTerms('The site must load fast and look modern.')
  const highlighted = parts.filter((p): p is { term: string } => typeof p !== 'string').map((p) => p.term)
  assert.deepEqual(highlighted, ['fast', 'modern'])
  assert.equal(parts.map((p) => (typeof p === 'string' ? p : p.term)).join(''), 'The site must load fast and look modern.')
})

test('groupProjects groups duplicate project names case-insensitively while preserving order', () => {
  const first = createProject('Online store', 'Shop 1.', 'Jay', ticketDraft())
  const other = createProject('Booking App', 'Book.', 'Jay', ticketDraft())
  const second = createProject('Online Store', 'Shop 2.', 'Jay', ticketDraft())
  const groups = groupProjects([first, other, second])
  assert.equal(groups.length, 2)
  assert.equal(groups[0].name, 'Online store')
  assert.deepEqual(groups[0].projects.map((p) => p.id), [first.id, second.id])
  assert.equal(groups[1].name, 'Booking App')
  assert.deepEqual(groups[1].projects.map((p) => p.id), [other.id])
})

test('isSecurityRisk classifies applicable requirements and ignores excluded items', () => {
  const authItem = {
    text: 'Customers should be able to sign up and log in with passwords.',
    source: 'Customers should be able to sign up and log in with passwords.',
    category: 'Functional' as const,
    status: 'Needs review' as const,
  }
  const paymentExclusion = {
    text: 'No online payments.',
    source: 'No online payments.',
    category: 'Functional' as const,
    status: 'Excluded' as const,
  }
  const designItem = {
    text: 'Use clean typography on the homepage.',
    source: 'Use clean typography on the homepage.',
    category: 'Non-functional' as const,
    status: 'Needs review' as const,
  }
  assert.deepEqual(isSecurityRisk(authItem), ['Authentication & access'])
  assert.deepEqual(isSecurityRisk(paymentExclusion), [])
  assert.deepEqual(isSecurityRisk(designItem), [])
  assert.deepEqual(
    isSecurityRisk(designItem, [{ item: 0, type: 'Missing', prompt: 'Should users upload custom logos?' }]),
    ['Security & attack surface'],
  )
})

test('overlapping conflict questions keep an item conflicting until all are answered', () => {
  const review = {
    items: [0, 1, 2].map((n) => ({
      text: `Requirement ${n}`, source: `Requirement ${n}`,
      status: 'Conflicting' as const, category: 'Constraint' as const,
    })),
    questions: [
      { item: 0, related: 2, type: 'Conflict' as const, prompt: 'When is content due?' },
      { item: 0, related: 2, type: 'Conflict' as const, prompt: 'When does launch happen?' },
    ],
  }

  respond(review, 0, 'Use the revised schedule')
  assert.equal(review.items[0].status, 'Conflicting')
  assert.equal(review.items[2].status, 'Conflicting')
  respond(review, 1, 'Launch on May 10')
  assert.equal(review.items[0].status, 'Needs review')
  assert.equal(review.items[2].status, 'Needs review')
})

test('resolving ambiguity first keeps an outstanding conflict visible', () => {
  const review = launchDraft()
  review.questions.push({ item: 1, type: 'Ambiguous', prompt: 'When?' })
  respond(review, review.questions.findIndex((q) => q.type === 'Ambiguous'), 'May 8')
  assert.equal(review.items[1].status, 'Conflicting')
  respond(review, 0, 'Move launch to May 10')
  assert.equal(review.items[1].status, 'Needs review')
})
