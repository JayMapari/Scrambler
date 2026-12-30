import type { Review } from './model'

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

export function draftError(error: unknown): string {
  if (error instanceof SignInRequired) return 'Sign in to use Gemini.'
  if (error instanceof AnalysisUnavailable)
    return 'Gemini is unavailable. Check the server’s Gemini key and model settings.'
  return 'Gemini could not return a valid draft. Please retry.'
}
