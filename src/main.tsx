/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen, Plus } from './icons'
import '@fontsource-variable/dm-sans/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import './style.css'
import { Header, Landing } from './Landing'
import { Chat, emptyChat } from './Chat'
import { createProject, example, exampleReview, groupProjects, projectVersions, type Project } from './model'
import { draftError, requestAnalysis, SignInRequired } from './analysis'
import { Workspace } from './Workspace'
import { Account, Login, ServerProjects } from './Account'
import { ProjectRow } from './ProjectRow'
import { workspaceRoute } from './projects'
import {
  clearLocalSession, cognitoConfigured, completeSignIn, fetchAuthConfig, loadLocalSession,
  restoreLocalSession, type AuthConfig, type Session,
} from './session'

const projectsMode = import.meta.env.MODE === 'projects'
const params = new URLSearchParams(location.search)
const returning = cognitoConfigured && (params.has('code') || params.has('error'))
if (returning) history.replaceState(null, '', location.pathname + '#projects')

function load(key: string): Project[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

function App() {
  const [saved, setSaved] = useState(() => cognitoConfigured ? undefined : loadLocalSession())
  const [session, setSession] = useState<Session>()
  const [connecting, setConnecting] = useState(returning || Boolean(saved))
  const [loginError, setLoginError] = useState('')

  function disconnect() {
    clearLocalSession()
    setSession(undefined)
  }

  useEffect(() => {
    const pending = returning ? completeSignIn(params) : saved && restoreLocalSession(saved)
    if (!pending) return
    pending.then(setSession).catch(() => {
      disconnect()
      setLoginError(saved ? 'Please sign in again to open your projects.' : 'Could not complete sign-in. Please try again.')
      history.replaceState(null, '', saved ? '#login' : '#account')
    }).finally(() => {
      setSaved(undefined)
      setConnecting(false)
    })
  }, [saved])

  useEffect(() => {
    if (!session) return
    const timer = setTimeout(disconnect, Math.max(0, session.expires - Date.now()))
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('scrambler.logout')
    if (channel) channel.onmessage = ({ data }) => {
      if (data?.provider === session.provider && data.subject === session.subject) disconnect()
    }
    function onPageShow(event: PageTransitionEvent) {
      // A page restored from browser history might have missed a logout.
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', onPageShow)
    return () => {
      clearTimeout(timer)
      channel?.close()
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [session])

  if (connecting) return <main className="wrap pt-10" role="status">Checking your session…</main>

  // The legacy v1 list mixed owners. Leave it untouched and never guess who owns it.
  const owner = session ? session.provider + ':' + session.subject : 'guest'
  return <ProjectApp key={owner} storageKey={'scrambler.projects.v2:' + owner}
    session={session} disconnect={disconnect} loginError={loginError}
    onAuthenticated={next => {
      if (location.hash === '#account') history.replaceState(null, '', '#projects')
      setLoginError('')
      setSession(next)
    }} />
}

// Remount the entire workspace on identity changes, including drafts, files and history.
function ProjectApp({ session, storageKey, disconnect, loginError, onAuthenticated }: {
  session?: Session
  storageKey: string
  disconnect: () => void
  loginError: string
  onAuthenticated: (session: Session) => void
}) {
  const [hash, setRoute] = useState(location.hash)
  const { route, page } = workspaceRoute(hash)
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>()
  const [authAttempt, setAuthAttempt] = useState(0)
  const accounts = projectsMode || cognitoConfigured || authConfig?.local || Boolean(session)
  const authRoute = route === '#login' || route === '#signup'
  const listing = route === '#projects' || route.startsWith('#projects/')
  const needsLogin = projectsMode && !session
  const account = route === '#account' || route.startsWith('#account/') || authRoute ||
    (needsLogin && (listing || route.startsWith('#project/')))
  useEffect(() => {
    if (cognitoConfigured || session) return
    const controller = new AbortController()
    void fetchAuthConfig(controller.signal).then((config) => {
      if (!controller.signal.aborted) setAuthConfig(config)
    })
    return () => controller.abort()
  }, [authAttempt, session])
  useEffect(() => {
    // Redirect before mounting the library so its requests match the current hash.
    if (session && authRoute) {
      history.replaceState(null, '', '#projects')
      setRoute('#projects')
    }
  }, [session, authRoute])
  const [projects, setProjects] = useState(() => needsLogin ? [] : load(storageKey))
  const [warning, setWarning] = useState(false)
  const [demo, setDemo] = useState(() => ({
    ...createProject(example.name, example.source, 'Example client', exampleReview),
    id: 'example',
  }))
  const [chat, setChat] = useState(emptyChat)
  const [chatKey, setChatKey] = useState(0)
  const [pending, setPending] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const active = useRef<AbortController | null>(null)
  function resetHome() {
    active.current?.abort()
    active.current = null
    setPending(false)
    setAnalysisError('')
    setChat(emptyChat)
    setChatKey((current) => current + 1)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  useEffect(() => {
    function update() {
      active.current?.abort()
      active.current = null
      setPending(false)
      setAnalysisError('')
      setRoute(location.hash)
      requestAnimationFrame(() => {
        const section = document.getElementById(location.hash.slice(1))
        if (section) section.scrollIntoView()
        else window.scrollTo({ top: 0, behavior: 'instant' })
      })
    }
    update()
    window.addEventListener('hashchange', update)
    return () => {
      active.current?.abort()
      window.removeEventListener('hashchange', update)
    }
  }, [])
  function persist(updated: Project[]) {
    if (needsLogin) return
    setProjects(updated)
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated))
      setWarning(false)
    } catch {
      setWarning(true)
    }
  }
  function save(p: Project) {
    if (p.id === 'example') setDemo(p)
    else persist([p, ...projects.filter((other) => other.id !== p.id)])
  }
  function removeMany(ids: Set<string>) {
    persist(projects.filter((other) => !ids.has(other.id)))
  }
  function remove(id: string) {
    // A group URL uses a member ID so names never appear in browser history.
    if (id === groupId) {
      const remaining = selectedGroup?.projects.find(project => project.id !== id)
      if (remaining) location.replace('#projects/' + remaining.id)
    }
    removeMany(new Set([id]))
  }
  async function analyzeProject(sourceOverride?: string) {
    if (active.current || needsLogin) return
    const { name, actor } = chat
    const source = sourceOverride ?? chat.source
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setAnalysisError('')
    try {
      const draft = await requestAnalysis(source, AbortSignal.any([
        controller.signal, AbortSignal.timeout(60000),
      ]), session?.token)
      if (controller.signal.aborted || location.hash !== route) return
      const project = createProject(name, source, actor, draft)
      save(project)
      setChat(emptyChat)
      location.hash = 'project/' + project.id
    } catch (error) {
      if (controller.signal.aborted) return
      if (session && error instanceof SignInRequired) disconnect()
      else setAnalysisError(draftError(error))
    } finally {
      if (active.current === controller) {
        active.current = null
        setPending(false)
      }
    }
  }
  const current = route === '#example' ? demo : projects.find((p) => route === '#project/' + p.id)
  const groups = groupProjects(projects)
  const currentGroup = current && current.id !== 'example'
    ? groups.find((group) => group.key === current.name.trim().toLocaleLowerCase())
    : undefined
  const groupId = route.startsWith('#projects/') ? route.slice('#projects/'.length) : ''
  const selectedGroup = groupId ? groups.find(group => group.projects.some(p => p.id === groupId)) : undefined
  const guide = ['#how-it-works', '#features', '#faq'].includes(route)
  const creating = !account && !guide && !current && !listing && !route.startsWith('#project/')
  const authenticating = account && !session
  const chatPage = creating || (page === 'new-version' && !authenticating && !!(current || account))
  const emptyLibrary = !groups.length && (
    <div className="panel library-empty">
      <FolderOpen size={32} />
      <h3>No saved projects yet</h3>
      <p className="my-3 muted">Start a project or explore a sample brief.</p>
      <a className="link" href="#example">
        View example <ArrowRight size={16} />
      </a>
    </div>
  )
  return (
    <div className={'app min-h-screen' + (chatPage || authenticating ? ' chat-shell' : '')}>
      <Header
        onHome={resetHome}
        authHref={accounts ? (session ? '#account' : '#login') : undefined}
        authLabel={session ? (session.user?.name || 'Account') : 'Sign in'}
        signedIn={Boolean(session)}
      />
      {guide ? <Landing onExample={() => (location.hash = 'example')} /> : (
      <main className={chatPage ? 'wrap chat-page' : authenticating ? 'wrap auth-page' : 'wrap pb-20 pt-10'}>
        {!account && warning && (
          <p role="alert">
            Browser storage unavailable. Changes are only in memory. Export your brief before
            leaving.
          </p>
        )}
        {account ? (
          session && authRoute ? <p role="status">Signing in…</p> :
          session && route.startsWith('#account/') && route !== '#account/' ?
            <ServerProjects key={route} route={route} page={page} token={session.token} userName={session.user?.name} disconnect={disconnect} /> :
          session ? <Account session={session} disconnect={disconnect} /> : (
            <Login
              error={loginError}
              config={authConfig}
              retry={() => {
                setAuthConfig(undefined)
                setAuthAttempt(attempt => attempt + 1)
              }}
              initialMode={route === '#signup' ? 'signup' : 'login'}
              onAuthenticated={onAuthenticated}
            />
          )
        ) : current ? (
          <Workspace
            key={hash}
            page={page}
            project={current}
            save={save}
            versions={currentGroup?.projects}
            token={session?.token}
            requiresLogin={needsLogin}
            disconnect={disconnect}
          />
        ) : creating ? (
          <Chat key={chatKey} draft={chat} update={setChat} submit={analyzeProject} busy={pending} token={session?.token}
            error={analysisError && analysisError + ' Nothing was saved.'}
            requiresLogin={needsLogin} disconnect={disconnect} />
        ) : groupId ? (
          <div className="narrow mx-auto">
            <a href="#projects" className="link mb-6">
              <ArrowLeft size={16} />
              My projects
            </a>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1>{selectedGroup?.name ?? 'Project versions'}</h1>
              <a href="#new" className="small primary btn">
                <Plus size={16} />
                New project
              </a>
            </div>
            <p className="muted my-6">Select a version to open it.</p>
            {selectedGroup ? (
              selectedGroup.projects.map((p, index) => {
                const versionNumber = selectedGroup.projects.length - index
                const savedAt = new Date(p.history.at(-1)!.time).toLocaleString()
                const count = projectVersions(p.history).length
                return (
                  <ProjectRow
                    key={p.id}
                    href={'#project/' + p.id}
                    name={`Version ${versionNumber}`}
                    version={count}
                    time={p.history.at(-1)!.time}
                    subtitle={
                      `${count} ${count === 1 ? 'version' : 'versions'} · ${savedAt}`
                    }
                    onDelete={() => remove(p.id)}
                  />
                )
              })
            ) : (
              <div className="panel library-empty">
                <FolderOpen size={32} />
                <h3>No saved versions left</h3>
                <p className="my-3 muted">Return to your projects list to start or open another project.</p>
                <a className="link" href="#projects">
                  Back to My projects <ArrowRight size={16} />
                </a>
              </div>
            )}
          </div>
        ) : (
          <div className="narrow mx-auto">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-7">
              <h1>My projects</h1>
              <div className="flex flex-wrap gap-2">
                <a href="#new" className={session ? 'small btn' : 'small primary btn'}>
                  <Plus size={16} />
                  {session ? 'New browser project' : 'New project'}
                </a>
                {session && <a className="btn small primary" href="#account/new">
                  <Plus size={16} /> New server project
                </a>}
              </div>
            </div>
            {session ? (
              <ServerProjects key={route} route={route} token={session.token} userName={session.user?.name}
                disconnect={disconnect} empty={emptyLibrary} />
            ) : (
              <p className="muted mb-6">
                Guest projects are available to anyone using this browser.{' '}
                {accounts && <a className="link" href="#login">Sign in to see your projects</a>}
              </p>
            )}
            {session && groups.length > 0 && <h2 className="text-xl mt-7">Saved in this browser</h2>}
            {groups.map((group) => {
              const latest = group.projects[0]
              const href = group.projects.length > 1
                ? '#projects/' + latest.id
                : '#project/' + latest.id
              return (
                <ProjectRow
                  key={group.key}
                  href={href}
                  name={group.name}
                  version={projectVersions(latest.history).length}
                  time={latest.history.at(-1)!.time}
                  subtitle={null}
                  onDelete={() => removeMany(new Set(group.projects.map((item) => item.id)))}
                />
              )
            })}
            {!session && emptyLibrary}
          </div>
        )}
      </main>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
