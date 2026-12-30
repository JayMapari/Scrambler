// Cognito public client. Only short-lived PKCE state survives the redirect.
const origin = import.meta.env.VITE_COGNITO_ORIGIN
const client = import.meta.env.VITE_COGNITO_CLIENT_ID
const key = 'scrambler.login'
const callback = location.origin + location.pathname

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
  sessionStorage.setItem(key, JSON.stringify({ state, verifier, start: Date.now() }))
  location.assign(url)
}

export function signOut() {
  const url = endpoint('/logout')
  url.search = new URLSearchParams({ client_id: client, logout_uri: callback }).toString()
  location.assign(url)
}

export async function completeSignIn(params: URLSearchParams) {
  const pending = sessionStorage.getItem(key)
  sessionStorage.removeItem(key)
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
  return { token: access_token as string, expires: Date.now() + expires_in * 1000 }
}
