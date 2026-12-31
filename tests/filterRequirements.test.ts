import test from 'node:test'
import assert from 'node:assert/strict'
import { exampleReview, type Review } from '../src/model.ts'
import { filterRequirements } from '../src/filterRequirements.ts'

function sampleReview(): Review {
  return {
    items: [
      {
        text: 'Users can browse catalog',
        source: 'Guests browse products without signing in.',
        category: 'Functional',
        status: 'Confirmed',
        criterion: { text: 'Catalog renders in 200ms', status: 'Approved' },
      },
      {
        text: 'Launch on May 1',
        source: 'Launch on May 1.',
        category: 'Constraint',
        status: 'Conflicting',
      },
      {
        text: 'Photos arrive May 8',
        source: 'Product photos arrive May 8.',
        category: 'Constraint',
        status: 'Conflicting',
      },
      {
        text: 'Offline mode',
        source: '',
        category: 'Non-functional',
        status: 'Unmentioned',
        criterion: { text: 'Cache last view', status: 'Proposed' },
      },
    ],
    questions: [
      {
        item: 1,
        related: 2,
        type: 'Conflict',
        prompt: 'Which schedule date should change?',
        answer: 'Move launch to May 10',
      },
      {
        item: 0,
        type: 'Missing',
        prompt: 'Should filtering be included?',
        followUp: 'Which filter facets are required?',
      },
    ],
  }
}

test('returns every item with zero-based ids for All and empty or whitespace query', () => {
  const results = filterRequirements(exampleReview, 'All', '   ')
  assert.equal(results.length, exampleReview.items.length)
  assert.deepEqual(
    results.map((entry) => entry.id),
    exampleReview.items.map((_, index) => index),
  )
  assert.deepEqual(
    results.map((entry) => entry.item),
    exampleReview.items,
  )
})

test('filters by status while preserving original zero-based indices', () => {
  const results = filterRequirements(exampleReview, 'Unmentioned', '')
  assert.deepEqual(
    results.map((entry) => entry.id),
    [6, 7],
  )
  assert.deepEqual(
    results.map((entry) => entry.item.text),
    ['Product reviews', 'Wishlists'],
  )
})

test('searches item text, source, status, category, and criterion fields case-insensitively', () => {
  const review = sampleReview()

  assert.deepEqual(
    filterRequirements(review, 'All', '  OFFLINE  ').map((r) => r.id),
    [3],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'without signing in').map((r) => r.id),
    [0],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'conflicting').map((r) => r.id),
    [1, 2],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'NON-FUNCTIONAL').map((r) => r.id),
    [3],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', '200ms').map((r) => r.id),
    [0],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'proposed').map((r) => r.id),
    [3],
  )
})

test('searches linked question prompts, answers, and followUp including related items', () => {
  const review = sampleReview()

  assert.deepEqual(
    filterRequirements(review, 'All', 'schedule date').map((r) => r.id),
    [1, 2],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'may 10').map((r) => r.id),
    [1, 2],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'filter facets').map((r) => r.id),
    [0],
  )
  assert.deepEqual(
    filterRequirements(review, 'All', 'no such term').map((r) => r.id),
    [],
  )
})

test('combines status filter and trimmed case-insensitive query', () => {
  const review = sampleReview()
  assert.deepEqual(
    filterRequirements(review, 'Conflicting', '  may 10  ').map((r) => r.id),
    [1, 2],
  )
  assert.deepEqual(
    filterRequirements(review, 'Confirmed', 'may 10').map((r) => r.id),
    [],
  )
  assert.deepEqual(
    filterRequirements(exampleReview, 'Unmentioned', 'wishlists').map((r) => r.id),
    [7],
  )
})

test('filters Confirmed and Assumed statuses accurately', () => {
  const review: Review = {
    items: [
      ...sampleReview().items,
      { text: 'Email notifications are enabled', source: '', category: 'Functional', status: 'Assumed' },
    ],
    questions: sampleReview().questions,
  }
  assert.deepEqual(
    filterRequirements(review, 'Confirmed', '').map((r) => r.id),
    [0],
  )
  assert.deepEqual(
    filterRequirements(review, 'Assumed', '').map((r) => r.id),
    [4],
  )
})

test('categorizes source-backed Needs review items as Confirmed while keeping non-source items in Needs review', () => {
  const review: Review = {
    items: [
      { text: 'Build the banking website', source: 'Build the banking website', category: 'Functional', status: 'Needs review' },
      { text: 'Unlinked draft item', source: '', category: 'Functional', status: 'Needs review' },
      { text: 'Load fast', source: 'Load fast', category: 'Non-functional', status: 'Ambiguous' },
    ],
    questions: [
      { item: 0, type: 'Missing', prompt: 'Which banking features are in MVP?' },
      { item: 2, type: 'Ambiguous', prompt: 'How fast?' },
    ],
  }
  assert.deepEqual(filterRequirements(review, 'Confirmed', '').map((r) => r.id), [0])
  assert.deepEqual(filterRequirements(review, 'Needs review', '').map((r) => r.id), [1])
  assert.deepEqual(filterRequirements(review, 'Ambiguous', '').map((r) => r.id), [2])
})
