import test from 'node:test'
import assert from 'node:assert/strict'
import { ticketDraft } from './fixtures.ts'
import { brief, createProject, example, exampleReview, hasOpenQuestion, respond, splitClarifiedText } from '../src/model.ts'

test('explicit exclusions and unmentioned suggestions stay outside approved scope', () => {
  const p = createProject('Shop', example.source, 'Reviewer', exampleReview)
  const { items } = p.history[0]
  assert.deepEqual(
    items.filter((i) => i.status === 'Excluded').map((i) => i.source),
    ['No online payments.'],
  )
  assert.deepEqual(
    items.filter((i) => i.status === 'Unmentioned').map((i) => i.text),
    ['Product reviews', 'Wishlists'],
  )
  assert.ok(items.every((i) => i.status !== 'Confirmed' && !i.criterion))
  assert.ok(!brief(p, 0).some(([t]) => t.includes('Approved')))
})

test('example links vague wording and both deadline statements', () => {
  const review = exampleReview
  assert.equal(review.questions.filter((q) => q.type === 'Ambiguous').length, 2)
  const conflict = review.questions.find((q) => q.type === 'Conflict')!
  assert.match(review.items[conflict.item].source, /May 1/)
  assert.match(review.items[conflict.related!].source, /May 8/)
  assert.ok(review.items.every(item => example.source.includes(item.source)))
})

test('follow-up depends on the answer and the source remains unchanged', () => {
  for (const answer of ['Yes', 'No']) {
    const r = ticketDraft()
    const source = r.items[0].source
    respond(r, 0, answer)
    assert.equal(hasOpenQuestion(r, 0), answer === 'Yes')
    assert.equal(r.items[0].source, source)
    assert.ok(r.items[0].text.includes(answer))
  }
})

test('brief reflects only the selected version and separates proposals', () => {
  const draft = ticketDraft()
  draft.questions = []
  const p = createProject('Tickets', draft.items[0].text, 'Sam', draft)
  const v = structuredClone(p.history[0])
  v.items[0].status = 'Confirmed'
  v.items[0].criterion = { text: 'Print one ticket', status: 'Proposed' }
  p.history.push(v)
  assert.equal(brief(p, 0).length, 2)
  const sections = Object.fromEntries(brief(p, 1))
  assert.deepEqual(sections['Proposed criteria'], ['Print one ticket'])
  assert.equal(sections['Approved acceptance criteria'], undefined)
})

test('splitClarifiedText structures both newline and legacy inline question/answer pairs', () => {
  const prompt = 'What specific core features of Amazon should be included in the initial launch?'
  const answer = 'build the black ui and login page'
  const questions = [{ item: 0, type: 'Missing' as const, prompt, answer }]
  const expected = [
    { kind: 'text', text: 'I want an online shopping website like Amazon.' },
    { kind: 'qa', question: prompt, answer },
  ]
  assert.deepEqual(
    splitClarifiedText(`I want an online shopping website like Amazon.\n${prompt}\n${answer}`, questions),
    expected,
  )
  assert.deepEqual(
    splitClarifiedText(`I want an online shopping website like Amazon.\n${prompt} ${answer}`, questions),
    expected,
  )
})
