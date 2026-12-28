import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, brief, createProject, example, hasOpenQuestion, respond } from '../src/model.ts'

test('explicit exclusions and unmentioned suggestions stay outside approved scope', () => {
  const p = createProject('Shop', example.source, 'Reviewer')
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

test('flags vague wording and references both deadline statements', () => {
  const review = analyze(example.source)
  assert.equal(review.questions.filter((q) => q.type === 'Ambiguous').length, 2)
  const conflict = review.questions.find((q) => q.type === 'Conflict')!
  assert.match(review.items[conflict.item].source, /May 1/)
  assert.match(review.items[conflict.related!].source, /May 8/)
  assert.equal(
    analyze('Launch on May 9. Photos arrive May 1.').questions.some((q) => q.type === 'Conflict'),
    false,
  )
})

test('follow-up depends on the answer and the source remains unchanged', () => {
  for (const answer of ['Yes', 'No']) {
    const source = 'Users can search for tickets.'
    const r = analyze(source)
    respond(r, 0, answer)
    assert.equal(hasOpenQuestion(r, 0), answer === 'Yes')
    assert.equal(r.items[0].source, source)
    assert.ok(r.items[0].text.includes(answer))
  }
})

test('brief reflects only the selected version and separates proposals', () => {
  const p = createProject('Tickets', 'Users can print tickets. Launch on June 1.', 'Sam')
  const v = structuredClone(p.history[0])
  v.items[0].status = 'Confirmed'
  v.items[0].criterion = { text: 'Print one ticket', status: 'Proposed' }
  p.history.push(v)
  assert.equal(brief(p, 0).length, 2)
  const sections = Object.fromEntries(brief(p, 1))
  assert.deepEqual(sections['Proposed criteria'], ['Print one ticket'])
  assert.equal(sections['Approved acceptance criteria'], undefined)
})
