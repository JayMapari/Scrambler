import test from 'node:test'
import assert from 'node:assert/strict'
import { isDraft, requestAnalysis, requestCriterion, requestRevision } from '../src/analysis.ts'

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

test('requestRevision accepts grounded PDF answers for open questions and rejects ungrounded answers', async (t) => {
  const signal = new AbortController().signal
  const snapshot = {
    actor: 'Jay',
    time: '2026-12-30T10:00:00Z',
    change: 'Created project',
    before: '',
    after: 'Users sign in.',
    items: [{ text: 'Users sign in.', source: 'Users sign in.', category: 'Functional', status: 'Needs review' as const }],
    questions: [
      { item: 0, type: 'Missing' as const, prompt: 'Which login methods are needed?' },
      { item: 0, type: 'Missing' as const, prompt: 'Is MFA required?' },
    ],
  }
  const pdfText = '[Answers.pdf]\nEmail and Google sign-in.\nYes, MFA is required for admins.'
  const validRevision = {
    ...snapshot,
    change: 'Requirements reviewed',
    before: 'Version 1',
    after: '0 requirements added · 2 answers recorded · 2 answers checked · 0 flagged · 0 open questions',
    items: [{
      ...snapshot.items[0],
      text: 'Users sign in.\nWhich login methods are needed?\nEmail and Google sign-in.\nIs MFA required?\nYes, MFA is required for admins.',
    }],
    questions: [
      {
        ...snapshot.questions[0],
        answer: 'Email and Google sign-in.',
        answeredBy: 'Jay',
        answeredVersion: 2,
        assessment: { result: 'Valid' as const, reason: 'Specific login methods.', version: 2 },
      },
      {
        ...snapshot.questions[1],
        answer: 'Yes, MFA is required for admins.',
        answeredBy: 'Jay',
        answeredVersion: 2,
        assessment: { result: 'Valid' as const, reason: 'Clear MFA policy.', version: 2 },
      },
    ],
  }
  let output: unknown = validRevision
  t.mock.method(globalThis, 'fetch', async () => Response.json(output))
  const accepted = await requestRevision(snapshot, 1, pdfText, signal)
  assert.equal(accepted.questions[0].answer, 'Email and Google sign-in.')

  output = {
    ...validRevision,
    questions: [
      { ...validRevision.questions[0], answer: 'Invented answer not in PDF' },
      validRevision.questions[1],
    ],
  }
  await assert.rejects(requestRevision(snapshot, 1, pdfText, signal), /Incomplete review/)

  output = {
    ...validRevision,
    items: [{ ...validRevision.items[0], text: 'Tampered text.' }],
  }
  await assert.rejects(requestRevision(snapshot, 1, pdfText, signal), /Invalid revision/)
})
