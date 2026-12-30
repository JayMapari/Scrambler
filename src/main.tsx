/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen, Plus } from './icons'
import '@fontsource-variable/dm-sans/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import './style.css'
import { Header, Landing } from './Landing'
import { Chat, emptyChat } from './Chat'
import { createProject, example, exampleReview, groupProjects, type Project } from './model'
import { draftError, requestAnalysis } from './analysis'
import { Workspace } from './Workspace'
import { Account, Login } from './Account'
import { ProjectRow } from './ProjectRow'
import { completeSignIn } from './session'

const accounts = import.meta.env.MODE === 'projects'
const params = new URLSearchParams(location.search)
const returning = accounts && (params.has('code') || params.has('error'))
if (returning) history.replaceState(null, '', location.pathname + '#account')

const key = 'scrambler.projects.v1'
function load(): Project[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

function App() {
  const [route, setRoute] = useState(location.hash)
  const [session, setSession] = useState<Awaited<ReturnType<typeof completeSignIn>>>()
  const [connecting, setConnecting] = useState(returning)
  const [loginError, setLoginError] = useState('')
  useEffect(() => {
    if (returning) completeSignIn(params)
      .then(setSession)
      .catch(() => setLoginError('Could not complete sign-in. Please try again.'))
      .finally(() => setConnecting(false))
  }, [])
  useEffect(() => {
    if (!session) return
    const timer = setTimeout(() => setSession(undefined), session.expires - Date.now())
    return () => clearTimeout(timer)
  }, [session])
  const [projects, setProjects] = useState(load)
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
    return () => window.removeEventListener('hashchange', update)
  }, [])
  function save(p: Project) {
    if (p.id === 'example') {
      setDemo(p)
      return
    }
    const updated = [p, ...projects.filter((other) => other.id !== p.id)]
    setProjects(updated)
    try {
      localStorage.setItem(key, JSON.stringify(updated))
      setWarning(false)
    } catch {
      setWarning(true)
    }
  }
  function removeMany(ids: Set<string>) {
    const updated = projects.filter((other) => !ids.has(other.id))
    setProjects(updated)
    try {
      localStorage.setItem(key, JSON.stringify(updated))
      setWarning(false)
    } catch {
      setWarning(true)
    }
  }
  function remove(id: string) {
    removeMany(new Set([id]))
  }
  async function analyzeProject(sourceOverride?: string) {
    if (active.current) return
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
      if (!controller.signal.aborted) setAnalysisError(draftError(error))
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
  const groupKey = route.startsWith('#projects/') ? decodeURIComponent(route.slice('#projects/'.length)) : ''
  const selectedGroup = groupKey ? groups.find((group) => group.key === groupKey) : undefined
  const account = accounts && (route === '#account' || route.startsWith('#account/'))
  const guide = ['#how-it-works', '#features', '#faq'].includes(route)
  const listing = route === '#projects' || route.startsWith('#projects/')
  const creating = !account && !guide && !current && !listing && !route.startsWith('#project/')
  return (
    <div className={'app min-h-screen' + (creating ? ' chat-shell' : '')}>
      <Header onHome={resetHome} />
      {guide ? <Landing onExample={() => (location.hash = 'example')} /> : (
      <main className={creating ? 'wrap chat-page' : 'wrap pb-20 pt-10'}>
        {!account && warning && (
          <p role="alert">
            Browser storage unavailable. Changes are only in memory. Export your brief before
            leaving.
          </p>
        )}
        {account ? (
          connecting ? <p role="status">Signing in…</p> :
          session ? <Account key={route} route={route} token={session.token}
            disconnect={() => setSession(undefined)} /> : <Login error={loginError} />
        ) : current ? (
          <Workspace
            key={current.id}
            project={current}
            save={save}
            versions={currentGroup?.projects}
            token={session?.token}
            requiresLogin={accounts && !session}
          />
        ) : creating ? (
          <Chat key={chatKey} draft={chat} update={setChat} submit={analyzeProject} busy={pending} token={session?.token}
            error={analysisError && analysisError + ' Nothing was saved.'}
            requiresLogin={accounts && !session} />
        ) : groupKey ? (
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
                return (
                  <ProjectRow
                    key={p.id}
                    href={'#project/' + p.id}
                    name={`Version ${versionNumber}`}
                    version={p.history.length}
                    time={p.history.at(-1)!.time}
                    subtitle={
                      `${p.history.length} ${p.history.length === 1 ? 'revision' : 'revisions'} · ${savedAt}`
                    }
                    onDelete={() => remove(p.id)}
                  />
                )
              })
            ) : (
              <div className="panel text-center">
                <FolderOpen size={32} className="mx-auto mb-5" />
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
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1>My projects</h1>
              <a href="#new" className="small primary btn">
                <Plus size={16} />
                New project
              </a>
            </div>
            <p className="muted my-6">Saved in this browser on this device.</p>
            {accounts && <a className="link mb-5" href="#account">Open server projects →</a>}
            {groups.map((group) => {
              const latest = group.projects[0]
              const href = group.projects.length > 1
                ? '#projects/' + encodeURIComponent(group.key)
                : '#project/' + latest.id
              return (
                <ProjectRow
                  key={group.key}
                  href={href}
                  name={group.name}
                  version={latest.history.length}
                  time={latest.history.at(-1)!.time}
                  subtitle={null}
                  onDelete={() => removeMany(new Set(group.projects.map((item) => item.id)))}
                />
              )
            })}
            {!groups.length && (
              <div className="panel text-center">
                <FolderOpen size={32} className="mx-auto mb-5" />
                <h3>No saved projects yet</h3>
                <p className="my-3 muted">Start a project or explore a sample brief.</p>
                <a className="link" href="#example">
                  View example <ArrowRight size={16} />
                </a>
              </div>
            )}
          </div>
        )}
      </main>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
