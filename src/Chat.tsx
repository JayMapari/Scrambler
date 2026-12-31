import { useEffect, useRef, useState } from 'react'
import { Cube } from './Cube'
import { ArrowRight, ArrowUp, Check, CirclePlay, CornerDownLeft, Lightbulb, LockKeyhole, Pencil, Sparkles } from './icons'
import { example } from './model'
import { SignInRequired } from './analysis'
import { AttachmentControl, AttachmentPreviews } from './AttachmentTray'
import { extractAttachment, validateAttachments } from './attachments'
import './chat.css'

const prompts = [
  { field: 'name', title: 'Project name', placeholder: 'Type your project name…', limit: 80 },
  { field: 'actor', title: 'Your name', placeholder: 'Type your name…', limit: 60 },
  { field: 'source', title: 'Requirements', placeholder: 'Describe what you’d like to build…', limit: 500000 },
] as const

export const emptyChat = { name: '', actor: '', source: '', step: 0, files: [] as File[] }
type ChatDraft = typeof emptyChat

type Props = {
  draft: ChatDraft
  update: (draft: ChatDraft) => void
  submit: (source?: string) => void
  busy: boolean
  error: string
  server?: boolean
  requiresLogin?: boolean
  token?: string
  disconnect?: () => void
}

export function Chat({ draft, update, submit, busy: analyzing, error, server, requiresLogin, token, disconnect }: Props) {
  const { step, name, actor, files } = draft
  const [fileError, setFileError] = useState('')
  const [progress, setProgress] = useState('')
  const [dragging, setDragging] = useState(false)
  const active = useRef<AbortController | null>(null)
  const extractedCache = useRef(new WeakMap<File, string>())
  const busy = analyzing || !!progress
  const [edit, setEdit] = useState<{ index: number; value: string }>()
  const composer = useRef<HTMLFormElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const field = prompts[edit?.index ?? step]
  const value = edit?.value ?? draft[field.field]
  const last = field.field === 'source'
  const hasFiles = last && files.length > 0
  const overLimit = last && value.length > field.limit
  const blocked = busy || (!hasFiles && (!value.trim() || overLimit)) || (last && requiresLogin)
  const action = edit ? 'Save edit' : last ? (server ? 'Analyze and save' : 'Analyze project')
    : 'Send ' + field.title.toLowerCase()
  const questions = [
    'Hi! What’s the name of your project?',
    server ? 'What should I call you in this chat?' : 'Great! What’s your name?',
    `Thanks, ${actor}! What should ${name} do? Include any features, deadlines or constraints you have in mind.`,
  ]

  useEffect(() => {
    if (busy || (!step && !edit)) return
    const form = composer.current
    form?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
    form?.parentElement?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [step, edit?.index, busy, error])

  useEffect(() => () => active.current?.abort(), [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [value, last])

  function addFiles(added: File[]) {
    if (!last || busy || !added.length) return
    const next = [...files, ...added]
    const problem = validateAttachments(next)
    setFileError(problem)
    if (!problem) update({ ...draft, files: next })
  }

  async function readAndAnalyze() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const route = location.hash
    setFileError('')
    let combined = draft.source.trim()
    try {
      for (const [index, file] of files.entries()) {
        let text = extractedCache.current.get(file)
        if (!text) {
          setProgress(`Reading file ${index + 1} of ${files.length}`)
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
          text = await extractAttachment(file, signal, token)
          if (controller.signal.aborted || location.hash !== route) return
          extractedCache.current.set(file, text)
        }
        const filename = file.name.replace(/[\u0000-\u001f\u007f]/g, ' ')
        combined += (combined ? '\n\n' : '') + '[' + filename + ']\n' + text
      }
      if (controller.signal.aborted || location.hash !== route) return
      if (!combined.trim()) {
        setFileError('No readable text was found in the attached files.')
        return
      }
      if (combined.length > prompts[2].limit) {
        setFileError(`Combined text exceeds the ${prompts[2].limit.toLocaleString()} character limit. Use fewer or shorter files.`)
        return
      }
      active.current = null
      setProgress('')
      submit(combined)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (token && reason instanceof SignInRequired) disconnect?.()
      else setFileError(reason instanceof Error ? reason.message : 'Could not read this file. Try again.')
    } finally {
      if (active.current === controller) {
        active.current = null
        setProgress('')
      }
    }
  }

  function change(text: string) {
    if (edit) setEdit({ ...edit, value: text })
    else update({ ...draft, [field.field]: text })
  }

  function send() {
    if (blocked) return
    if (edit) {
      update({ ...draft, [field.field]: value.trim() })
      setEdit(undefined)
    } else if (hasFiles) {
      void readAndAnalyze()
    } else if (last) {
      submit()
    } else {
      update({ ...draft, [field.field]: value.trim(), step: step + 1 })
    }
  }

  return (
    <section className={'intake' + (step ? ' in-progress' : '')} aria-labelledby="chat-title">
      <div className="intake-intro">
        <Cube />
        <h1 id="chat-title">Let’s start <span>your project</span></h1>
        {!step && <p>Turn notes, screenshots and PDFs into a project brief.</p>}
      </div>
      <div className="chat-desk">
        <ol className="chat-progress" aria-label="Project setup">
          {prompts.map(({ title }, index) => (
            <li key={title} className={index < step ? 'complete' : ''} aria-current={index === step ? 'step' : undefined}>
              <span>{index < step ? <Check aria-hidden="true" size={15} /> : index + 1}</span>
              {title}
            </li>
          ))}
        </ol>
        <div className="chat-thread" role="log" aria-label="Project conversation">
          {prompts.slice(0, step + 1).map(({ field, title }, index) => (
            <div className="chat-turn" key={field}>
              <div className="assistant-message">
                <span className="assistant-avatar"><Sparkles aria-hidden="true" size={20} /></span>
                <span className="chat-bubble">{questions[index]}</span>
              </div>
              {index < step && (
                <div className="user-message">
                  <button type="button" disabled={busy || !!edit} aria-label={'Edit ' + title.toLowerCase()}
                    onClick={() => setEdit({ index, value: draft[field] })}>
                    <Pencil aria-hidden="true" size={15} />
                  </button>
                  <span className="chat-bubble">{draft[field]}</span>
                </div>
              )}
            </div>
          ))}
        </div>
        <div className={'compose-area' + (dragging ? ' dropping' : '')}
          onDragOver={event => {
            if (!last || !event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            if (!busy) setDragging(true)
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={event => {
            if (!last || !event.dataTransfer.files.length) return
            event.preventDefault()
            setDragging(false)
            addFiles(Array.from(event.dataTransfer.files))
          }}>
          {edit && (
            <div className="editing-note">
              Editing {field.title.toLowerCase()}
              <button type="button" onClick={() => setEdit(undefined)}>Cancel</button>
            </div>
          )}
          {last && fileError && <p role="alert" className="chat-error">{fileError}</p>}
          {last && error && <p role="alert" className="chat-error">{error}</p>}
          {progress && <div className="file-progress chat-busy">
            <span role="status" className="analyzing-status">
              <span className="analyzing-text">{progress}</span>
              <span className="analyzing-dots">
                <span>.</span><span>.</span><span>.</span>
              </span>
            </span>
            <button type="button" className="link" onClick={() => active.current?.abort()}>Cancel</button>
          </div>}
          {overLimit && <p role="alert" className="chat-error">
            Shorten the description by {value.length - field.limit} characters before analysis.
          </p>}
          {analyzing && (
            <p role="status" className="chat-busy analyzing-status">
              <span className="analyzing-text">Analyzing your requirements</span>
              <span className="analyzing-dots">
                <span>.</span><span>.</span><span>.</span>
              </span>
            </p>
          )}
          <form className={'chat-compose' + (last ? ' multiline' : '')} ref={composer} aria-busy={busy}
            onSubmit={event => { event.preventDefault(); send() }}>
            {last ? (
              <>
                <AttachmentPreviews files={files} disabled={busy}
                  onRemove={index => {
                    setFileError('')
                    update({ ...draft, files: files.filter((_, i) => i !== index) })
                  }} />
                <textarea ref={textareaRef} aria-label="Project description" value={value} required={!hasFiles} rows={3}
                  maxLength={overLimit ? undefined : field.limit} placeholder={field.placeholder} disabled={busy}
                  onPaste={event => {
                    if (!event.clipboardData.files.length) return
                    event.preventDefault()
                    addFiles(Array.from(event.clipboardData.files))
                  }}
                  onChange={event => change(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      send()
                    }
                  }} />
                <div className="chat-compose-footer">
                  <AttachmentControl disabled={busy} onAdd={addFiles} />
                  {!busy && (
                    <button className={'chat-send' + (hasFiles ? ' read-files' : '')} aria-label={action} title={action} disabled={blocked}>
                      <span>{action}</span>
                      <ArrowUp aria-hidden="true" size={22} />
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <input aria-label={field.title} value={value} required autoComplete="off" enterKeyHint="next"
                  maxLength={field.limit} placeholder={field.placeholder} disabled={busy}
                  onChange={event => change(event.target.value)} />
                {!busy && (
                  <button className="chat-send" aria-label={action} title={action} disabled={blocked}>
                    <span>{edit ? 'Save' : 'Next'}</span>
                    <ArrowRight aria-hidden="true" size={19} />
                  </button>
                )}
              </>
            )}
          </form>
          <div className="compose-tools">
            {last && !value && !hasFiles ? (
              <button type="button" onClick={() => {
                change(example.source)
                composer.current?.querySelector('textarea')?.focus()
              }}><Lightbulb size={16} /> Use example</button>
            ) : last ? <span /> : (
              <a href="#example"><CirclePlay size={16} /> View example</a>
            )}
            <span className="send-hint">{last ? 'Shift + Enter for a new line' : <>Press <kbd>Enter <CornerDownLeft size={12} /></kbd> to send</>}</span>
          </div>
          {last && requiresLogin && <a className="link mt-2" href="#account">Sign in to use Gemini</a>}
        </div>
      </div>
      <div className="chat-info">
        <span><LockKeyhole size={14} /> {server ? 'Decisions use your account ID.' : 'Projects are saved in this browser.'}</span>
        {step === 2 && <span>{hasFiles
          ? 'Attachments are read and analyzed with Gemini. Scrambler saves only the extracted text.'
          : 'Gemini analyzes your requirements. Use sample data.'}</span>}
        {!server && import.meta.env.MODE === 'projects' &&
          <a href={requiresLogin ? '#login' : '#account/new'} className="link">{requiresLogin ? 'Sign in for server projects' : 'Use server projects instead'} <ArrowRight size={14} /></a>}
      </div>
    </section>
  )
}
