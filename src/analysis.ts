import type { Review, Revision } from './model'
import type { ReviewMode } from './projects'

function record(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).every((field) => fields.includes(field))
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

// Check the draft boundary before writing an API response into local project history.
export function isDraft(value: unknown, source: string): value is Review {
  if (!record(value, ['items', 'questions'])) return false
  const { items, questions } = value
  if (!Array.isArray(items) || !Array.isArray(questions)) return false
  for (const item of items) {
    if (!record(item, ['text', 'source', 'category', 'status']) || !nonempty(item.text))
      return false
    if (!['Functional', 'Non-functional', 'Constraint'].includes(item.category as string))
      return false
    if (item.status === 'Unmentioned' || item.status === 'Assumed') {
      if (item.source !== '') return false
    } else if (
      !['Needs review', 'Ambiguous', 'Conflicting', 'Excluded'].includes(item.status as string)
      || item.text !== item.source || !source.includes(item.text)
    ) return false
  }
  if (!items.some((item) => item.source)) return false
  const canAsk = (id: unknown): id is number =>
    typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < items.length
    && !['Excluded', 'Unmentioned', 'Assumed'].includes(items[id].status)
  const conflicts = new Set<number>()
  const ambiguities = new Set<number>()
  for (const q of questions) {
    if (!record(q, ['item', 'prompt', 'type', 'related', 'followUp'])
      || !canAsk(q.item) || !nonempty(q.prompt)) return false
    if ('followUp' in q && (q.type !== 'Missing' || !nonempty(q.followUp))) return false
    if (q.type === 'Conflict') {
      if (!canAsk(q.related) || q.item === q.related) return false
      conflicts.add(q.item)
      conflicts.add(q.related)
    } else {
      if ('related' in q) return false
      if (q.type === 'Ambiguous') ambiguities.add(q.item)
      else if (q.type !== 'Missing') return false
    }
  }
  return items.every((item, index) =>
    (item.status !== 'Conflicting' || conflicts.has(index))
    && (item.status !== 'Ambiguous' || ambiguities.has(index)),
  )
}

export class AnalysisUnavailable extends Error {}

export class SignInRequired extends Error {}

async function requestDraft(path: string, body: object, signal: AbortSignal, token?: string): Promise<unknown> {
  const response = await fetch('/api/v1/' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
    signal,
    redirect: 'error',
    cache: 'no-store',
  })
  if (response.status === 401) throw new SignInRequired()
  if (response.status === 503) throw new AnalysisUnavailable('Gemini unavailable')
  if (response.status !== 200) throw new Error('Analysis unavailable')
  return response.json()
}

export async function requestAnalysis(source: string, signal: AbortSignal, token?: string): Promise<Review> {
  const draft = await requestDraft('analysis', { source }, signal, token)
  if (!isDraft(draft, source)) throw new Error('Invalid draft')
  return draft
}

export async function requestCriterion(requirement: string, signal: AbortSignal, token?: string): Promise<string> {
  const draft = await requestDraft('criterion', { requirement }, signal, token)
  if (!record(draft, ['text']) || !nonempty(draft.text) || draft.text.length > 16000)
    throw new Error('Invalid criterion')
  return draft.text.trim()
}

export async function requestFollowUp(source: string, signal: AbortSignal, token?: string) {
  const draft = await requestDraft('analysis/follow-up', { source }, signal, token)
  if (!record(draft, ['text']) || typeof draft.text !== 'string' || draft.text.length > 1000)
    throw new Error('Invalid follow-up')
  return draft.text.trim()
}

export async function requestRevision(snapshot: Revision, version: number, text: string,
  signal: AbortSignal, token?: string, mode: ReviewMode = 'both'): Promise<Revision> {
  const revised = await requestDraft('analysis/revision', { snapshot, version, text, mode }, signal, token) as Revision
  if (!Array.isArray(revised?.items) || !Array.isArray(revised.questions) ||
      revised.items.length < snapshot.items.length || revised.change !== 'Requirements reviewed' ||
      !nonempty(revised.after) || !nonempty(revised.time) || revised.actor !== snapshot.actor ||
      revised.questions.some((q, i) => !nonempty(q.prompt) || !revised.items[q.item] ||
        (q.related !== undefined && !revised.items[q.related]) ||
        (q.parent !== undefined && (q.parent >= i || !revised.questions[q.parent]?.answer)))) {
    throw new Error('Invalid revision')
  }
  const questionKey = (q: Revision['questions'][number]) => JSON.stringify([q.item, q.related, q.type, q.prompt])
  const priorAnswered = snapshot.questions.filter(q => q.answer)
  const openCounts = new Map<string, number>()
  for (const q of snapshot.questions) {
    if (!q.answer) {
      const key = questionKey(q)
      openCounts.set(key, (openCounts.get(key) ?? 0) + 1)
    }
  }
  const answers = revised.questions.filter(q => q.answer)
  const addedAnswers: Revision['questions'] = []
  let priorCursor = 0
  for (const q of answers) {
    const prior = priorAnswered[priorCursor]
    if (prior && q.item === prior.item && q.prompt === prior.prompt && q.answer === prior.answer) {
      if (q.assessment?.version !== version + 1 || !nonempty(q.assessment.reason))
        throw new Error('Incomplete review')
      priorCursor++
      continue
    }
    const key = questionKey(q)
    const remaining = openCounts.get(key) ?? 0
    if (mode === 'requirements' || remaining <= 0 || !text || !text.includes(q.answer!) ||
        q.answeredVersion !== version + 1 || q.assessment?.version !== version + 1 ||
        !nonempty(q.assessment.reason)) {
      throw new Error('Incomplete review')
    }
    openCounts.set(key, remaining - 1)
    addedAnswers.push(q)
  }
  if (priorCursor !== priorAnswered.length) throw new Error('Incomplete review')
  if (revised.items.some((item, i) => {
    if (!nonempty(item.text)) return true
    if (i >= snapshot.items.length) return mode === 'answers' || !nonempty(item.source) || !text.includes(item.source)
    const original = snapshot.items[i]
    if (item.source !== original.source) return true
    if (item.text === original.text) return false
    const expected = original.text + addedAnswers
      .filter(q => q.item === i || q.related === i)
      .map(q => '\n' + q.prompt + '\n' + q.answer)
      .join('')
    return item.text !== expected
  })) {
    throw new Error('Invalid revision')
  }
  return revised
}

export function draftError(error: unknown): string {
  if (error instanceof SignInRequired) return 'Sign in to use Gemini.'
  if (error instanceof AnalysisUnavailable)
    return 'Gemini is unavailable. Check the server’s Gemini key and model settings.'
  return 'Gemini could not return a valid draft. Please retry.'
}
