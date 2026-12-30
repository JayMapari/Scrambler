import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Plus } from './icons'
import { Chat, emptyChat } from './Chat'
import { Workspace } from './Workspace'
import { ProjectRow } from './ProjectRow'
import { MissingBrief, projectApi, ProjectError, type Access, type Role, type Summary } from './projects'
import { signIn, signOut } from './session'
import type { Project } from './model'

export function Login({ error }: { error: string }) {
  const [problem, setProblem] = useState(error)
  return (
    <section className="narrow mx-auto">
      <h1>Server projects</h1>
      <p className="muted mt-3 mb-6">
        Sign in to keep projects and their decision history in your account.
        Local projects stay in this browser.
      </p>
      {problem && <p role="alert" className="mb-4">{problem}</p>}
      <button className="btn primary" onClick={() => signIn().catch(() =>
        setProblem('Sign-in unavailable. Check Cognito configuration and browser storage.'))}>
        Sign in with Cognito <ArrowRight size={18} />
      </button>
    </section>
  )
}

export function Account({ route, token, disconnect }: {
  route: string
  token: string
  disconnect: () => void
}) {
  const api = projectApi(token)
  const [list, setList] = useState<Summary[]>([])
  const [project, setProject] = useState<Project>()
  const [access, setAccess] = useState<Access>()
  const [subject, setSubject] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [chat, setChat] = useState(emptyChat)
  const active = useRef<AbortController | null>(null)
  const creating = route === '#account/new'
  const id = route.slice('#account/'.length)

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
    return run((signal) => Promise.all([api.list(signal), api.me(signal)]),
      ([projects, me]) => { setList(projects); setSubject(me.subject) })
  }

  return (
    <>
      <div className="no-print flex items-center justify-between mb-6">
        {project ? <span>Signed in</span> : <a href="#account" className="link">Server projects</a>}
        <button className="btn small" onClick={() => { disconnect(); signOut() }}>Sign out</button>
      </div>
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
              run((signal) => api.remove(id, signal), () => { location.hash = 'account' })}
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
        <Chat draft={chat} update={setChat} error={error} busy={busy} server token={token}
          submit={(sourceOverride) => run((signal) => api.create(chat.name, sourceOverride ?? chat.source, signal),
            (created) => { location.hash = 'account/' + created.id })} />
      ) : busy ? <p role="status">Loading…</p> : !id && (
        <div className="narrow mx-auto">
          <div className="flex items-center justify-between flex-wrap gap-4 mb-6">
            <h1>Your account</h1>
            <a className="btn small primary" href="#account/new"><Plus size={16} /> New server project</a>
          </div>
          {subject && <p className="muted break-all mb-4">Your account ID · {subject}</p>}
          {!error && !list.length && <p className="panel">No server projects yet.</p>}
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
                  setList((current) => current.filter((item) => item.id !== p.id))
                })}
            />
          ))}
          {error && <button className="btn" onClick={loadList}>Retry</button>}
        </div>
      )}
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
