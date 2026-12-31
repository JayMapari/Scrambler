import type { Project } from './model'

export type WorkspacePage = 'scope' | 'brief' | 'new-version' | 'compare'
export function workspaceRoute(hash: string): { route: string; page: WorkspacePage } {
  const match = /^(#(?:example|(?:account|project)\/[^/]+))\/(brief|new-version|compare)$/.exec(hash)
  if (!match || match[1] === '#account/new') return { route: hash, page: 'scope' }
  return { route: match[1], page: match[2] as WorkspacePage }
}

export type ReviewMode = 'both' | 'answers' | 'requirements'
export type Decision =
  | { kind: 'undo' }
  | { kind: 'acceptAllAnswers' }
  | { kind: 'confirmAll' }
  | { kind: 'revise'; text?: string; mode?: ReviewMode }
  | { kind: 'answer' | 'edit' | 'propose' | 'ask' | 'followUp'; index: number; text: string }
  | { kind: 'acceptAnswer'; index: number; text?: never }
  | { kind: 'confirm' | 'exclude' | 'approve' | 'reject'; index: number; text?: never }
export type Action = Decision & { version: number }
export interface Summary {
  id: string
  name: string
  version: number
  time: string
  display_version?: number
}

export type Role = 'client' | 'manager' | 'developer' | 'viewer'
export interface Access {
  subject: string
  role: Role | 'owner'
  members: { subject: string; role: Role }[]
  names?: Record<string, string>
  actions: (Action['kind'] | 'archive')[]
  archiveEnabled: boolean
}

export class ProjectError extends Error {
  constructor(public readonly status: number, message?: string) {
    super(message ?? ({
      401: 'Your session is invalid or expired. Sign in again.',
      403: 'Your role does not allow this action. Reopen the project to refresh access.',
      404: 'This project is unavailable to this account.',
      409: 'A newer version exists. Reopen the project to review the latest changes.',
      422: 'Check your input and the current state of the requirement.',
      502: 'Analysis failed or returned an invalid draft.',
      503: 'The project service is not configured or is temporarily unavailable.',
      504: 'Analysis timed out.',
    } as Record<number, string>)[status] ?? 'Could not verify the result. Check your projects before retrying.')
  }
}

export class MissingBrief extends ProjectError {
  constructor() {
    super(404, 'No archived brief is available for this version.')
  }
}

export function projectApi(token: string) {
  async function send(path: string, signal: AbortSignal, body?: object, method?: string) {
    const result = await fetch('/api/v1' + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method: method ?? (body ? 'POST' : 'GET'),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([signal, AbortSignal.timeout(65000)]),
      cache: 'no-store',
      redirect: 'error',
    })
    if (!result.ok) throw new ProjectError(result.status)
    return result
  }
  async function request<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
    return (await send(path, signal, body)).json()
  }
  const path = (id: string) => '/projects/' + encodeURIComponent(id)
  return {
    me: (signal: AbortSignal) => request<{ subject: string }>('/me', signal),
    list: (signal: AbortSignal) => request<Summary[]>('/projects', signal),
    read: (id: string, signal: AbortSignal) => request<Project>(path(id), signal),
    access: (id: string, signal: AbortSignal) => request<Access>(path(id) + '/access', signal),
    async brief(id: string, version: number, archive: boolean, signal: AbortSignal) {
      try {
        const result = await send(path(id) + '/briefs/' + version, signal, archive ? {} : undefined)
        return result.blob()
      } catch (error) {
        if (!(error instanceof ProjectError) || error.status !== 404) throw error
        // Both a missing document and revoked membership return 404.
        await send(path(id) + '/access', signal)
        throw new MissingBrief()
      }
    },
    create: (name: string, source: string, signal: AbortSignal) =>
      request<Project>('/projects', signal, { name, source }),
    act: (id: string, action: Action, signal: AbortSignal) =>
      request<Project>(path(id) + '/actions', signal, action),
    remove: (id: string, signal: AbortSignal) =>
      send(path(id), signal, undefined, 'DELETE').then(() => undefined),
  }
}
