import type { Review } from '../src/model.ts'

export function ticketDraft(): Review {
  const text = 'Users can print tickets.'
  return {
    items: [{ text, source: text, category: 'Functional', status: 'Needs review' }],
    questions: [{ item: 0, type: 'Missing', prompt: 'Deadline?', followUp: 'When?' }],
  }
}

export function launchDraft(): Review {
  return {
    items: ['Launch May 1.', 'Photos arrive May 8.'].map(text => ({
      source: text, text, category: 'Constraint', status: 'Conflicting',
    })),
    questions: [{ item: 0, related: 1, type: 'Conflict', prompt: 'Which date should change?' }],
  }
}
