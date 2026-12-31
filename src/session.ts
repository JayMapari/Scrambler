// Cognito PKCE client plus local email/password session helpers.
import { projectApi } from './projects'

const origin = import.meta.env.VITE_COGNITO_ORIGIN
const client = import.meta.env.VITE_COGNITO_CLIENT_ID
const loginKey = 'scrambler.login'
const localKey = 'scrambler.local_session'
const callback = location.origin + location.pathname

export const cognitoConfigured = import.meta.env.MODE === 'projects' && Boolean(origin && client)

export type LocalUser = {
  subject: string
  email: string
  name: string
}

export type Session = {
  token: string
  expires: number
  subject: string
  provider: 'cognito' | 'local'
  user?: LocalUser
}

export type AuthConfig = {
  local: boolean
  cognito: boolean
}

function endpoint(path: string) {
  if (!origin || !client || !origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw new Error('Configure the Cognito origin and public client on the server build.')
  return new URL(path, origin)
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function signIn() {
  const url = endpoint('/oauth2/authorize')
  const verifier = encode(crypto.getRandomValues(new Uint8Array(48)))
  const state = encode(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  url.search = new URLSearchParams({
    client_id: client, response_type: 'code', scope: 'openid', redirect_uri: callback,
    code_challenge_method: 'S256', code_challenge: encode(new Uint8Array(digest)), state,
  }).toString()
  sessionStorage.setItem(loginKey, JSON.stringify({ state, verifier, start: Date.now() }))
  location.assign(url)
}

export function signOut() {
  const url = endpoint('/logout')
  url.search = new URLSearchParams({ client_id: client, logout_uri: callback }).toString()
  location.assign(url)
}

export async function completeSignIn(params: URLSearchParams): Promise<Session> {
  const pending = sessionStorage.getItem(loginKey)
  sessionStorage.removeItem(loginKey)
  const code = params.get('code')
  if (!pending || !code || params.has('error') ||
    params.getAll('code').length !== 1 || params.getAll('state').length !== 1) throw new Error()
  const { state, verifier, start } = JSON.parse(pending)
  const age = Date.now() - start
  if (!state || state !== params.get('state') || !Number.isFinite(start) ||
    age < 0 || age > 600000 || typeof verifier !== 'string' || !verifier) throw new Error()
  const response = await fetch(endpoint('/oauth2/token'), {
    method: 'POST',
    body: new URLSearchParams({
      client_id: client, grant_type: 'authorization_code', code, redirect_uri: callback,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error()
  const { access_token, expires_in } = await response.json()
  if (!access_token || typeof access_token !== 'string' || !Number.isFinite(expires_in)
    || expires_in <= 0) throw new Error()
  const expires = Date.now() + expires_in * 1000
  const { subject } = await projectApi(access_token).me(AbortSignal.timeout(15000))
  if (typeof subject !== 'string' || !subject.trim()) throw new Error()
  return { token: access_token, expires, subject, provider: 'cognito' }
}

function saveLocalSession(session: Session) {
  try {
    const { token, expires, provider } = session
    sessionStorage.setItem(localKey, JSON.stringify({ token, expires, provider }))
  } catch {
    // Session still works in memory when storage is blocked.
  }
}

export function clearLocalSession() {
  try {
    sessionStorage.removeItem(localKey)
  } catch {
    // Ignore storage removal errors.
  }
}

type SavedSession = Pick<Session, 'token' | 'expires'>

export function loadLocalSession(): SavedSession | undefined {
  try {
    const raw = sessionStorage.getItem(localKey)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<Session>
    if (
      parsed.provider !== 'local' ||
      typeof parsed.token !== 'string' ||
      !parsed.token.startsWith('scr_') ||
      typeof parsed.expires !== 'number' ||
      !Number.isFinite(parsed.expires) ||
      parsed.expires <= Date.now()
    ) {
      sessionStorage.removeItem(localKey)
      return undefined
    }
    return { token: parsed.token, expires: parsed.expires }
  } catch {
    clearLocalSession()
    return undefined
  }
}

export class AuthError extends Error {}

function isLocalUser(value: unknown): value is LocalUser {
  const user = value as Partial<LocalUser> | null
  return typeof user?.subject === 'string' && user.subject.trim() !== '' &&
    typeof user.email === 'string' && typeof user.name === 'string'
}

// Never select a project library using a profile cached in the browser.
export async function restoreLocalSession(saved: SavedSession): Promise<Session> {
  const response = await fetch('/api/v1/auth/me', {
    headers: { Authorization: 'Bearer ' + saved.token },
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new AuthError('Please sign in again to open your projects.')
  const user = await response.json()
  if (!isLocalUser(user) || saved.expires <= Date.now()) throw new AuthError()
  return { ...saved, provider: 'local', subject: user.subject, user }
}

async function submitLocalAuth(path: string, body: object, signal: AbortSignal): Promise<Session> {
  let response: Response
  try {
    response = await fetch('/api/v1/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new AuthError('Could not reach the server. Check that the backend is running.')
  }
  if (!response.ok) {
    let detail = ''
    try {
      const data = await response.json() as { detail?: unknown }
      if (typeof data.detail === 'string') detail = data.detail
    } catch {
      // Use status-based fallback below.
    }
    throw new AuthError(detail || ({
      401: 'Invalid email or password.',
      409: 'An account with this email already exists.',
      422: 'Check your name, email address, and password (at least 8 characters).',
      503: 'Local sign-in is not configured on this server.',
    } as Record<number, string>)[response.status] || 'Authentication failed. Please try again.')
  }
  const data = await response.json() as { access_token?: unknown; expires_in?: unknown; user?: unknown }
  const user = data.user
  if (
    typeof data.access_token !== 'string' ||
    !data.access_token.startsWith('scr_') ||
    typeof data.expires_in !== 'number' ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0 ||
    !isLocalUser(user)
  ) {
    throw new AuthError('Unexpected response from authentication server.')
  }
  const session: Session = {
    token: data.access_token,
    expires: Date.now() + data.expires_in * 1000,
    provider: 'local',
    subject: user.subject,
    user: { subject: user.subject, email: user.email, name: user.name },
  }
  if (!signal.aborted) saveLocalSession(session)
  return session
}

export function loginWithPassword(email: string, password: string, signal: AbortSignal) {
  return submitLocalAuth('login', { email, password }, signal)
}

export function signupWithPassword(name: string, email: string, password: string, signal: AbortSignal) {
  return submitLocalAuth('signup', { name, email, password }, signal)
}

export async function logoutLocal(token: string) {
  clearLocalSession()
  try {
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    // Clearing local state still completes sign-out on network errors.
  }
}

export async function fetchAuthConfig(signal: AbortSignal): Promise<AuthConfig | null> {
  try {
    const response = await fetch('/api/v1/auth/config', {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      cache: 'no-store',
      redirect: 'error',
    })
    if (!response.ok) return null
    const data = await response.json() as Partial<AuthConfig>
    if (typeof data.local === 'boolean' && typeof data.cognito === 'boolean') {
      return { local: data.local, cognito: data.cognito }
    }
    return null
  } catch {
    return null
  }
}
