import assert from 'node:assert/strict'
import test from 'node:test'
import { isDraft } from '../src/analysis.ts'
import { brief, createProject, hasOpenQuestion, respond } from '../src/model.ts'

test('AT-01/11: only a source-backed draft with undecided suggestions can cross the client boundary', () => {
  const source = 'Guests browse products.'
  const statement = { text: source, source, category: 'Functional', status: 'Needs review' }
  const suggestion = { text: 'Wishlists', source: '', category: 'Functional', status: 'Unmentioned' }
  const draft = { items: [statement, suggestion], questions: [] }
  assert.equal(isDraft(draft, source), true)

  for (const invalid of [
    { items: [suggestion], questions: [] },
    { ...draft, items: [statement, { ...suggestion, status: 'Confirmed' }] },
    { ...draft, items: [{ ...statement, criterion: { text: 'Open a product', status: 'Approved' } }] },
    { ...draft, items: [{ ...statement, source: 'Users browse products.' }] },
    { ...draft, questions: [{ type: 'Missing', item: 1, prompt: 'Who needs this?' }] },
    { ...draft, questions: [{ type: 'Missing', item: 0, prompt: 'When?', answer: 'Today' }] },
  ]) {
    assert.equal(isDraft(invalid, source), false, JSON.stringify(invalid))
  }
})

test('AT-02/05/09: resolving one dependency leaves unrelated questions and sources intact', () => {
  const launch = 'Launch on May 1.'
  const photos = 'Photos arrive May 8.'
  const copy = 'Content arrives May 10.'
  const speed = 'Users need fast searches.'
  const source = [launch, photos, copy, speed].join('\n')
  const project = createProject('Gallery', source, 'Sample reviewer', {
    items: [launch, photos, copy, speed].map(text => ({
      text, source: text, category: text === speed ? 'Non-functional' : 'Constraint',
      status: text === speed ? 'Ambiguous' : 'Conflicting',
    })),
    questions: [
      { item: 0, related: 1, type: 'Conflict', prompt: 'Photos arrive after launch. What changes?' },
      { item: 0, related: 2, type: 'Conflict', prompt: 'Content arrives after launch. What changes?' },
      { item: 3, type: 'Ambiguous', prompt: 'How fast?' },
    ],
  })
  const review = project.history[0]
  const indexOf = (excerpt: string) => review.items.findIndex((item) => item.source === excerpt)
  const question = review.questions.findIndex((q) => q.type === 'Conflict' && q.related === indexOf(photos))
  assert.ok(question >= 0)
  assert.equal(review.questions[question].item, indexOf(launch))
  assert.deepEqual(
    review.questions.filter((q) => q.type === 'Ambiguous').map((q) => review.items[q.item].source),
    [speed],
  )

  const resolution = 'Use illustrations until May 8.'
  respond(review, question, resolution)
  assert.equal(hasOpenQuestion(review, indexOf(photos)), false)
  assert.equal(hasOpenQuestion(review, indexOf(launch)), true)
  assert.equal(hasOpenQuestion(review, indexOf(copy)), true)
  assert.equal(hasOpenQuestion(review, indexOf(speed)), true)
  assert.deepEqual(review.items.map((item) => item.source), [launch, photos, copy, speed])
  assert.deepEqual(
    review.items.filter((item) => item.text.includes(resolution)).map((item) => item.source),
    [launch, photos],
  )
  const sections = Object.fromEntries(brief(project, 0))
  assert.deepEqual(sections['Source description'], [source])
  assert.deepEqual(sections.Clarifications, ['1. ' + review.questions[question].prompt + '\n' + resolution])
  assert.equal(sections['Open questions'].length, 2)
  assert.deepEqual(sections['Confirmed requirements'], [photos])
})
