import test from 'node:test'
import assert from 'node:assert/strict'
import { isDraft, requestAnalysis, requestCriterion } from '../src/analysis.ts'

const source = 'Launch May 1. Assets arrive May 8.'
const items = ['Launch May 1.', 'Assets arrive May 8.'].map((text) => ({
  category: 'Constraint', status: 'Conflicting', text, source: text,
}))
const conflict = { type: 'Conflict', item: 0, related: 1, prompt: 'Which date can move?' }
const draft = { items, questions: [conflict] }

test('analysis sends only the description and accepts a linked draft', async (t) => {
  const signal = new AbortController().signal
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/analysis')
    assert.equal(init.method, 'POST')
    assert.equal(init.signal, signal)
    assert.deepEqual(JSON.parse(String(init.body)), { source })
    return Response.json(draft)
  })
  assert.deepEqual(await requestAnalysis(source, signal), draft)
})

test('invalid analysis cannot introduce decisions, fake sources or broken question links', () => {
  const suggestion = { text: 'Review board', category: 'Functional', status: 'Unmentioned', source: '' }
  assert.ok(isDraft({ ...draft, items: [...items, suggestion] }, source))
  const assumed = { ...suggestion, status: 'Assumed' }
  assert.ok(isDraft({ ...draft, items: [...items, assumed] }, source))
  assert.equal(isDraft({ ...draft, items: [...items, { ...assumed, source }] }, source), false)
  for (const patch of [
    { status: 'Confirmed' }, { source: 'invented', text: 'invented' },
    { criterion: { status: 'Approved' } }, { status: 'Excluded' },
  ]) {
    assert.equal(isDraft({ ...draft, items: [{ ...items[0], ...patch }, items[1]] }, source), false)
  }
  for (const patch of [{ answer: 'Yes' }, { related: 0 }, { related: 2 }, { item: -1 }]) {
    assert.equal(isDraft({ items, questions: [{ ...conflict, ...patch }] }, source), false)
  }
  assert.equal(isDraft({ items, questions: [] }, source), false)
  assert.equal(isDraft({ items: [suggestion], questions: [] }, source), false)
})

test('failed and malformed responses never yield a usable project draft', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(draft, { status: 503 }))
  await assert.rejects(requestAnalysis(source, new AbortController().signal), /unavailable/)
  t.mock.restoreAll()
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...draft, actor: 'server' }))
  await assert.rejects(requestAnalysis(source, new AbortController().signal), /Invalid draft/)
})

test('confirmation sends only current wording and accepts only criterion text', async (t) => {
  const signal = new AbortController().signal
  const requirement = 'Search quickly.\nHow quickly? Under 250 ms.'
  const proposal = 'Time a search and verify that results appear in under 250 ms.'
  let output: unknown = { text: proposal }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/criterion')
    assert.equal(init.method, 'POST')
    assert.equal(init.signal, signal)
    assert.deepEqual(JSON.parse(String(init.body)), { requirement })
    return Response.json(output)
  })
  assert.equal(await requestCriterion(requirement, signal), proposal)
  for (output of [null, [], {}, { text: ' ' }, { text: 1 }, { text: 'x'.repeat(16001) },
    { text: proposal, status: 'Approved' }, { text: proposal, actor: 'owner' }]) {
    await assert.rejects(requestCriterion(requirement, signal), /Invalid criterion/)
  }
})
