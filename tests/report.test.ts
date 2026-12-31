import assert from 'node:assert/strict'
import test from 'node:test'
import { addQuestion, createProject, example, exampleReview, hasOpenQuestion, respond } from '../src/model.ts'
import { buildReport } from '../src/report.ts'
import { ticketDraft } from './fixtures.ts'

test('handoff isolates the selected snapshot and reopens both sides of a conflict', () => {
  const p = createProject('Store', example.source, 'Owner', exampleReview)
  const v2 = structuredClone(p.history[0])
  respond(v2, 0, 'Use placeholders.', 'Client', 2)
  const v3 = structuredClone(v2)
  addQuestion(v3, 4, 'When will placeholders be removed?', 'Developer', 3, 0)
  p.history.push(v2, v3)
  for (const id of [4, 5]) {
    assert.equal(hasOpenQuestion(v2, id), false)
    assert.equal(hasOpenQuestion(v3, id), true)
    assert.equal(v3.items[id].status, 'Conflicting')
  }
  const original = JSON.stringify(buildReport(p, 0, false))
  assert.ok(!original.includes('Use placeholders.'))
  const handoff = JSON.stringify(buildReport(p, 1, true))
  assert.ok(!handoff.includes('When will placeholders'))
  assert.ok(!handoff.includes(example.source))
  assert.equal(handoff.match(/Use placeholders\./g)?.length, 1)
  assert.throws(() => addQuestion(v3, 4, 'When will placeholders be removed?', 'Developer', 4, 0))
})

test('a conditional insert preserves the parent of later discussion threads', () => {
  const review = ticketDraft()
  addQuestion(review, 0, 'Which format?', 'Developer', 2)
  respond(review, 1, 'A4', 'Client', 3)
  addQuestion(review, 0, 'Portrait or landscape?', 'Developer', 4, 1)
  respond(review, 0, 'Yes', 'Client', 5)
  assert.equal(review.questions[1].parent, 0)
  const child = review.questions[3]
  assert.equal(child.parent, 2)
  assert.equal(review.questions[child.parent!].answer, 'A4')
})
