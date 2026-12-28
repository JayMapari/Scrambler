import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen, Plus } from './icons'
import '@fontsource-variable/dm-sans/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import './style.css'
import { Landing, Logo } from './Landing'
import { createProject, example, type Project } from './model'
import { Workspace } from './Workspace'

const key = 'scrambler.projects.v1'
function load(): Project[] {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}

function App() {
  const [route, setRoute] = useState(location.hash)
  const [projects, setProjects] = useState(load)
  const [warning, setWarning] = useState(false)
  const [demo, setDemo] = useState(() => ({
    ...createProject(example.name, example.source, 'Example client'),
    id: 'example',
  }))
  const [name, setName] = useState('')
  const [source, setSource] = useState('')
  const [actor, setActor] = useState('')
  useEffect(() => {
    function update() {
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
  const current = route === '#example' ? demo : projects.find((p) => route === '#project/' + p.id)
  if (!['#new', '#projects', '#example'].includes(route) && !route.startsWith('#project/'))
    return <Landing onExample={() => (location.hash = 'example')} />
  return (
    <div className="app min-h-screen">
      <header className="wrap flex items-center justify-between py-7">
        <Logo />
        <a href="#projects" className="btn small">
          <FolderOpen size={17} />
          My projects
        </a>
      </header>
      <main className="wrap pb-20 pt-10">
        {warning && (
          <p role="alert">
            Browser storage unavailable. Changes are only in memory. Export your brief before
            leaving.
          </p>
        )}
        {current ? (
          <Workspace key={current.id} project={current} save={save} />
        ) : route === '#new' ? (
          <div className="narrow mx-auto">
            <a className="link mb-6" href="#projects">
              <ArrowLeft size={16} />
              My projects
            </a>
            <h1>Start a project</h1>
            <p className="muted mt-2">
              This preview uses local rules to suggest questions. Your project stays in this
              browser.
            </p>
            <form
              className="panel grid gap-6 mt-8"
              onSubmit={(e) => {
                e.preventDefault()
                if (!name.trim() || !source.trim() || !actor.trim()) return
                const p = createProject(name.trim(), source.trim(), actor.trim())
                save(p)
                setName('')
                setSource('')
                location.hash = 'project/' + p.id
              }}
            >
              <label>
                Project name
                <input
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Online store"
                />
              </label>
              <label>
                Your name
                <input
                  required
                  maxLength={60}
                  value={actor}
                  onChange={(e) => setActor(e.target.value)}
                  placeholder="Used for your decision history"
                />
              </label>
              <label>
                Project description
                <textarea
                  required
                  maxLength={8000}
                  rows={7}
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="What should we build? Include any deadlines, constraints, or features you want to leave out."
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    setSource(example.source)
                    setName(example.name)
                  }}
                >
                  Use example
                </button>
                <button
                  className="btn primary"
                  disabled={!name.trim() || !actor.trim() || !source.trim()}
                >
                  Analyze project <ArrowRight size={18} />
                </button>
              </div>
            </form>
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
            {projects.map((p) => (
              <a href={'#project/' + p.id} className="row" key={p.id}>
                <span>
                  {p.name}
                  <small className="block muted mt-1">
                    Version {p.history.length} · {new Date(p.history.at(-1)!.time).toLocaleString()}
                  </small>
                </span>
                <ArrowRight />
              </a>
            ))}
            {!projects.length && (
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
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
