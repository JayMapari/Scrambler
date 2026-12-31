import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Eye, EyeOff, FolderOpen, LoaderCircle, LockKeyhole, LogOut, Mail, UserRound } from './icons'
import { Cube } from './Cube'
import { Chat, emptyChat } from './Chat'
import { Workspace } from './Workspace'
import { ProjectRow } from './ProjectRow'
import { MissingBrief, projectApi, ProjectError, type Access, type Role, type Summary } from './projects'
import {
  AuthError,
  cognitoConfigured,
  loginWithPassword,
  logoutLocal,
  signIn,
  signOut,
  signupWithPassword,
  type AuthConfig,
  type Session,
} from './session'
import type { Project } from './model'
import './auth.css'

export function Login({ error, config, retry, initialMode = 'login', onAuthenticated }: {
  error: string
  config: AuthConfig | null | undefined
  retry: () => void
  initialMode?: 'login' | 'signup'
  onAuthenticated: (session: Session) => void
}) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [problem, setProblem] = useState(error)
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const previousTop = useRef<number | null>(null)
  const isSignup = mode === 'signup'
  const longEnough = Array.from(password).length >= 8
  const matches = longEnough && password === confirmPassword

  useEffect(() => {
    setMode(initialMode)
  }, [initialMode])

  useEffect(() => {
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setProblem(error)
    return () => active.current?.abort()
  }, [error, mode])

  const showLocalForm = !cognitoConfigured && config?.local === true

  // Keep the tabs moving with the form as the extra signup fields change its height.
  useLayoutEffect(() => {
    const element = card.current
    const top = previousTop.current
    previousTop.current = null
    if (!element || top === null || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const delta = top - element.getBoundingClientRect().top
    if (!delta) return
    const animation = element.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
      { duration: 300, easing: getComputedStyle(element).getPropertyValue('--ease-out') },
    )
    return () => animation.cancel()
  }, [mode])

  function switchMode(next: 'login' | 'signup') {
    if (next === mode) return
    previousTop.current = card.current?.getBoundingClientRect().top ?? null
    setMode(next)
    setProblem('')
    if (location.hash === '#account' || location.hash === '#login' || location.hash === '#signup') {
      location.hash = next
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !showLocalForm) return
    const trimmedEmail = email.trim().toLowerCase()
    const trimmedName = name.trim()
    if (mode === 'signup') {
      if (!trimmedName) {
        setProblem('Enter your name to create an account.')
        return
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
        setProblem('Enter a valid email address.')
        return
      }
      if (!longEnough) {
        setProblem('Use a password with at least 8 characters.')
        return
      }
      if (password !== confirmPassword) {
        setProblem('Passwords do not match.')
        return
      }
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail) || !password) {
      setProblem('Enter your email address and password.')
      return
    }

    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setProblem('')
    try {
      const session = mode === 'signup'
        ? await signupWithPassword(trimmedName, trimmedEmail, password, controller.signal)
        : await loginWithPassword(trimmedEmail, password, controller.signal)
      if (!controller.signal.aborted) onAuthenticated(session)
    } catch (err) {
      if (!controller.signal.aborted) {
        setProblem(err instanceof AuthError ? err.message : 'Could not complete sign-in. Please try again.')
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  return (
    <section className="auth-shell" aria-labelledby="auth-heading">
      <div className="auth-intro">
        <Cube />
        <p>From rough ideas<br />to <span>clear requirements.</span></p>
        <a className="link" href="#example">Explore a sample brief <ArrowUpRight size={17} /></a>
      </div>
      <div className="auth-card" ref={card}>
        <div className="auth-header" key={mode}>
          <h1 id="auth-heading">
            {cognitoConfigured ? 'Server projects' : (isSignup ? 'Create account' : 'Welcome back')}
          </h1>
          <p>
            {!cognitoConfigured
              ? (isSignup
                ? 'Save projects and share briefs with your team.'
                : 'Sign in to pick up where you left off.')
              : 'Sign in to keep projects and their decision history in your account. Local projects stay in this browser.'}
          </p>
        </div>

        {showLocalForm && (
          <div className="auth-tabs" data-mode={mode} role="tablist" aria-label="Authentication mode"
            onKeyDown={event => {
              if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key) || busy) return
              event.preventDefault()
              const signup = event.key === 'End' || (event.key !== 'Home' && !isSignup)
              switchMode(signup ? 'signup' : 'login')
              event.currentTarget.querySelectorAll('button')[signup ? 1 : 0].focus()
            }}>
            <button
              type="button"
              role="tab"
              id="login-tab"
              aria-controls="auth-panel"
              tabIndex={isSignup ? -1 : 0}
              aria-selected={!isSignup}
              disabled={busy}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              id="signup-tab"
              aria-controls="auth-panel"
              tabIndex={isSignup ? 0 : -1}
              aria-selected={isSignup}
              disabled={busy}
              onClick={() => switchMode('signup')}
            >
              Sign up
            </button>
          </div>
        )}

        {!cognitoConfigured && !showLocalForm && (
          config === undefined ? <p className="auth-loading" role="status"><LoaderCircle size={18} /> Checking sign-in options…</p> : (
            <div className="auth-notice">
              <p role="status">
                {config === null ? 'Could not reach the sign-in service. Please try again.'
                  : config.cognito ? 'Cognito sign-in is not configured for this app.'
                  : 'Email sign-in and account creation are disabled on this server.'}
              </p>
              <button type="button" className="link mt-2" onClick={retry}>Retry</button>
            </div>
          )
        )}

        {showLocalForm && (
          <div id="auth-panel" role="tabpanel" aria-labelledby={mode + '-tab'}>
            <form className="auth-form" key={mode} onSubmit={handleSubmit} onInput={() => setProblem('')}
              aria-busy={busy} noValidate>
              {isSignup && (
                <label className="auth-field" htmlFor="auth-name">
                  Full name
                  <UserRound aria-hidden="true" size={17} />
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    maxLength={80}
                    required
                    disabled={busy}
                    placeholder="Alex Rivera"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              )}

              <label className="auth-field" htmlFor="auth-email">
                Email address
                <Mail aria-hidden="true" size={17} />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  disabled={busy}
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              <div className="auth-field">
                <label htmlFor="auth-password">Password</label>
                <span className="auth-password-wrap">
                  <LockKeyhole aria-hidden="true" size={17} />
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSignup ? 'new-password' : 'current-password'}
                    aria-describedby={isSignup ? 'auth-password-hint' : undefined}
                    minLength={isSignup ? 8 : 1}
                    maxLength={128}
                    required
                    disabled={busy}
                    placeholder={isSignup ? 'At least 8 characters' : 'Enter your password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="auth-eye"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy}
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                {isSignup && <span id="auth-password-hint" className="auth-hint" data-valid={longEnough}>
                  {longEnough && <Check size={14} aria-hidden="true" />} Minimum 8 characters.
                </span>}
              </div>

              {isSignup && (
                <label className="auth-field" htmlFor="auth-confirm-password">
                  Confirm password
                  <LockKeyhole aria-hidden="true" size={17} />
                  {matches && <Check size={18} className="auth-match" aria-hidden="true" />}
                  <input
                    id="auth-confirm-password"
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={128}
                    required
                    disabled={busy}
                    placeholder="Re-enter your password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </label>
              )}

              {problem && <p role="alert" className="auth-alert">{problem}</p>}
              <button
                type="submit"
                className="btn primary auth-submit"
                disabled={busy}
              >
                {busy
                  ? (isSignup ? 'Creating account…' : 'Signing in…')
                  : (isSignup ? 'Create account' : 'Sign in')}
                {busy ? <LoaderCircle className="auth-spinner" size={18} /> : <ArrowRight size={17} />}
              </button>
            </form>
          </div>
        )}

        {cognitoConfigured && (
          <>
            {problem && <p role="alert" className="auth-alert">{problem}</p>}
            <button
              type="button"
              className="btn auth-cognito primary"
              disabled={busy}
              onClick={() => signIn().catch(() =>
                setProblem('Sign-in unavailable. Check Cognito configuration and browser storage.'))}
            >
              Sign in with Cognito <ArrowRight size={18} />
            </button>
          </>
        )}

        {showLocalForm && (
          <p className="auth-switch">
            {isSignup ? 'Already have an account?' : 'Need an account?'}
            <button
              type="button"
              disabled={busy}
              onClick={() => switchMode(isSignup ? 'login' : 'signup')}
            >
              {isSignup ? 'Sign in' : 'Create one'}
            </button>
          </p>
        )}
      </div>
    </section>
  )
}

export function Account({ session, disconnect }: { session: Session; disconnect: () => void }) {
  function handleSignOut() {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('scrambler.logout')
      channel.postMessage({ provider: session.provider, subject: session.subject })
      channel.close()
    }
    if (session.provider === 'local') {
      void logoutLocal(session.token)
      disconnect()
      location.hash = 'login'
    } else {
      disconnect()
      signOut()
    }
  }

  return (
    <div className="narrow mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-4 mb-6">
        <h1>Your account</h1>
        <button className="btn small" onClick={handleSignOut}>
          <LogOut size={15} /> Sign out
        </button>
      </div>
      {session.user && <>
        <h2 className="text-xl">{session.user.name}</h2>
        <p className="muted mt-2">{session.user.email}</p>
      </>}
      <p className="muted break-all my-4">Your account ID · {session.subject}</p>
      <a className="btn small primary" href="#projects"><FolderOpen size={16} /> My projects</a>
    </div>
  )
}

export function ServerProjects({ route, token, disconnect, empty }: {
  route: string
  token: string
  disconnect: () => void
  empty?: React.ReactNode
}) {
  const api = projectApi(token)
  const [list, setList] = useState<Summary[]>()
  const [project, setProject] = useState<Project>()
  const [access, setAccess] = useState<Access>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [chat, setChat] = useState(emptyChat)
  const active = useRef<AbortController | null>(null)
  const creating = route === '#account/new'
  const id = route.startsWith('#account/') ? route.slice('#account/'.length) : ''

  async function run<T>(task: (signal: AbortSignal) => Promise<T>, apply: (value: T) => void) {
    if (active.current) return false
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const value = await task(controller.signal)
      if (controller.signal.aborted || location.hash !== route) return false
      apply(value)
      return true
    } catch (e) {
      if (controller.signal.aborted) return false
      if (e instanceof ProjectError && e.status === 401) disconnect()
      else {
        if (e instanceof ProjectError && e.status === 404 && !(e instanceof MissingBrief)) {
          setProject(undefined)
          setAccess(undefined)
        }
        setError(e instanceof ProjectError ? e.message : new ProjectError(0).message)
        if (!creating) window.scrollTo(0, 0)
      }
      return false
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  // The parent keys this component by route, so results never cross project boundaries.
  useEffect(() => {
    if (!creating) {
      if (id) void run((signal) => Promise.all([api.read(id, signal), api.access(id, signal)]),
        ([project, access]) => { setProject(project); setAccess(access) })
      else void loadList()
    }
    return () => active.current?.abort()
  }, [])

  function loadList() {
    return run(signal => api.list(signal), setList)
  }

  if (!id) return (
    <>
      {error && <div className="panel mb-5" role="alert">
        <p>{error}</p>
        <button className="btn small mt-3" onClick={loadList}>Retry</button>
      </div>}
      {!list && !error && <p role="status">Loading server projects…</p>}
      {list?.length === 0 && !error && empty}
      {list && list.length > 0 && (
        <section aria-labelledby="server-projects">
          <h2 id="server-projects" className="text-xl">Server projects</h2>
          {list.map((p) => (
            <ProjectRow
              key={p.id}
              href={'#account/' + p.id}
              name={p.name}
              version={p.version}
              time={p.time}
              busy={busy}
              onDelete={() =>
                run((signal) => api.remove(p.id, signal), () => {
                  setList(list.filter((item) => item.id !== p.id))
                })}
            />
          ))}
        </section>
      )}
    </>
  )

  return (
    <>
      {!project && <a href="#projects" className="link mb-6"><ArrowLeft size={16} /> My projects</a>}
      {!creating && error && <p className="no-print panel mb-5" role="alert">{error}</p>}
      {project && access ? (
        <>
          <Sharing
            access={access}
            busy={busy}
            projectName={project.name}
            grant={(subject, role) =>
              run((signal) => api.grant(id, subject, role, signal), setAccess)}
            remove={() =>
              run((signal) => api.remove(id, signal), () => { location.hash = 'projects' })}
          />
          <Workspace project={project} access={access} submit={(action) =>
            run((signal) => api.act(project.id, action, signal), setProject)}
            archivedBrief={(version) => run(
              (signal) => api.brief(id, version, access.actions.includes('archive'), signal),
              (blob) => {
                const link = document.createElement('a')
                link.href = URL.createObjectURL(blob)
                link.download = 'brief-v' + version + '.docx'
                link.click()
                setTimeout(() => URL.revokeObjectURL(link.href), 30000)
              },
            )} />
        </>
      ) : creating ? (
        <Chat draft={chat} update={setChat} error={error} busy={busy} server token={token} disconnect={disconnect}
          submit={(sourceOverride) => run((signal) => api.create(chat.name, sourceOverride ?? chat.source, signal),
            (created) => { location.hash = 'account/' + created.id })} />
      ) : busy && <p role="status">Loading…</p>}
    </>
  )
}

function Sharing({ access, busy, projectName, grant, remove }: {
  access: Access
  busy: boolean
  projectName: string
  grant: (subject: string, role: Role | null) => Promise<boolean>
  remove: () => Promise<boolean>
}) {
  const [subject, setSubject] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  async function change(id: string, next: Role | null) {
    setNotice('')
    if (await grant(id, next)) {
      setSubject('')
      setNotice(next ? 'Access updated.' : 'Access removed.')
    }
  }
  return (
    <details className="panel no-print mb-6">
      <summary>Project access · {access.role}</summary>
      <p className="mt-3 break-all">Your account ID · {access.subject}</p>
      {access.role === 'owner' && (
        <>
          <p className="muted mt-3">Members can read all versions and download briefs.
            Verify the account ID before sharing. Use the same ID to change a role.</p>
          <form className="grid gap-3 my-4" onSubmit={(event) => {
            event.preventDefault()
            void change(subject.trim(), role)
          }}>
            <label>Member account ID
              <input required maxLength={128} value={subject} onChange={e => setSubject(e.target.value)} />
            </label>
            <label>Project role{' '}
              <select value={role} onChange={e => setRole(e.target.value as Role)}>
                <option value="viewer">Viewer · read only</option>
                <option value="developer">Developer · propose criteria</option>
                <option value="manager">Manager · edit, exclude, propose and archive</option>
                <option value="client">Client · answer, confirm, approve and reject</option>
              </select>
            </label>
            <p id="sharing-save-help" className="muted text-sm">Save access is unavailable when the account ID is empty or matches your own account ID.</p>
            <button className="btn small" aria-describedby="sharing-save-help" disabled={busy || !subject.trim() || subject.trim() === access.subject}>
              Save access
            </button>
          </form>
          <ul className="sharing-members">
            {access.members.map(member => (
              <li key={member.subject} className="sharing-member">
                <span className="break-all">{member.subject} · {member.role}</span>
                <button className="link" aria-label={`Remove ${member.subject}`} disabled={busy} onClick={() => change(member.subject, null)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <p role="status">{notice}</p>
          <div className="mt-5 pt-4 border-t border-[var(--line)]">
            <p className="muted text-sm mb-3">
              Deleting permanently removes this project and its database history for all members.
            </p>
            {confirmDelete ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn small danger"
                  disabled={busy}
                  aria-label={`Confirm delete ${projectName}`}
                  onClick={() => void remove().finally(() => setConfirmDelete(false))}
                >
                  Delete project
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn small danger"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                Delete project
              </button>
            )}
          </div>
        </>
      )}
    </details>
  )
}
