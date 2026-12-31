import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  CircleHelp,
  Moon,
  Sun,
  FolderOpen,
  Plus,
  ScanText,
  MessagesSquare,
  ListChecks,
  UserRound,
} from './icons'

export function Logo({ onClick }: { onClick?: () => void }) {
  return (
    <a href="#" className="brand" onClick={onClick}>
      <img src="/mark.svg" width="36" height="40" alt="" />
      Scrambler
    </a>
  )
}

export function Header({ onHome, authHref, authLabel, signedIn }: {
  onHome?: () => void
  authHref?: string
  authLabel?: string
  signedIn?: boolean
}) {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  function selectTheme(mode: 'light' | 'dark') {
    setLight(mode === 'light')
    document.documentElement.dataset.theme = mode
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', mode === 'light' ? '#f8f8fc' : '#090910',
    )
    try {
      localStorage.setItem('scrambler.theme', mode)
    } catch {
      // The chosen mode still applies when browser storage is disabled.
    }
  }
  return (
    <header className="site-header">
      <div className="wrap topbar">
        <Logo onClick={onHome} />
        <nav aria-label="Main">
          <a className="guide-link" href="#how-it-works" aria-label="How it works">
            <CircleHelp size={17} /><span>How it works</span>
          </a>
          <a className="library-link" href="#projects" aria-label="My projects">
            <FolderOpen size={17} /><span>My projects</span>
          </a>
          {authHref && (
            <a
              className={'auth-link' + (signedIn ? '' : ' auth-link-primary')}
              href={authHref}
              aria-label={signedIn ? 'Account' : 'Sign in'}
            >
              <UserRound size={17} /><span>{authLabel ?? (signedIn ? 'Account' : 'Sign in')}</span>
            </a>
          )}
        </nav>
        <div role="group" aria-label="Theme" className="theme-switch">
          <button aria-label="Light mode" title="Light mode" aria-pressed={light}
            onClick={() => selectTheme('light')}><Sun size={17} /></button>
          <button aria-label="Dark mode" title="Dark mode" aria-pressed={!light}
            onClick={() => selectTheme('dark')}><Moon size={17} /></button>
        </div>
      </div>
    </header>
  )
}

const steps = [
  [
    ScanText,
    'Describe your project',
    'Paste a client email or describe the idea in your own words. Review each requirement alongside the sentence it came from.',
  ],
  [
    MessagesSquare,
    'Clarify the details',
    'Answer focused questions about vague terms, missing details, and conflicting deadlines. Decide what belongs in scope.',
  ],
  [
    ListChecks,
    'Review the brief',
    'Confirm requirements and approve each acceptance criterion. Share the brief as a PDF or Word document.',
  ],
] as const

const features = [
  [
    'Scope boundary map',
    'See what the client requested, what they ruled out, and which suggestions still need a decision.',
    ['Product catalog', 'Online payments', 'Wishlists'],
    ['Requested', 'Excluded', 'Unmentioned'],
  ],
  [
    'Contradiction radar',
    'Compare conflicting statements side by side before you commit to a deadline.',
    ['Launch on May 1', 'Product photos arrive May 8', 'Which date should change?'],
    ['Deadline', 'Dependency', 'Open question'],
  ],
  [
    'Acceptance builder',
    'Review testable criteria one at a time. Only an explicit approval can move a proposal into the agreed brief.',
    ['Guests can browse products', 'A guest can open a product page without signing in.'],
    ['Confirmed', 'Proposed'],
  ],
] as const

const faqs = [
  [
    'What can I use as a project description?',
    'Type your notes, paste a screenshot, or attach images and PDFs in the Requirements step. Choose Read files to send attachments to Gemini. Check the extracted text and edit it before analysis.',
  ],
  [
    'How does the analysis work?',
    'Google Gemini analyzes your description and suggests questions. When you confirm a requirement, Gemini uses its current wording and clarifications to draft a criterion for your review. Only you can approve it.',
  ],
  [
    'Where are my projects saved?',
    'Local projects and decision history stay in this browser. Clearing site data removes local projects. Server projects stay in your account. Export a brief to keep a separate copy.',
  ],
  [
    'Can I share the brief with my team?',
    'Yes. Open the Brief tab in a project and download a Word document or use Print to save a PDF. Open questions and proposals are listed separately from approved work.',
  ],
]

export function Landing({ onExample }: { onExample: () => void }) {
  const [active, setActive] = useState(0)
  const feature = features[active]
  return (
    <main className="guide">
      <section className="wrap section" id="how-it-works">
        <div className="flex items-center justify-between flex-wrap gap-4 mb-10">
          <h1>How it works</h1>
          <nav aria-label="Guide" className="flex items-center gap-5">
            <a href="#features" className="link">Features</a>
            <a href="#faq" className="link">FAQ</a>
            <a href="#new" className="btn small primary">Start a project <ArrowRight size={16} /></a>
          </nav>
        </div>
        <div className="grid md:grid-cols-3 gap-5">
          {steps.map(([Icon, title, body], i) => (
            <article className="panel" key={title}>
              <div className="flex items-center justify-between mb-6">
                <Icon color="var(--accent)" size={28} />
                <span className="muted">0{i + 1}</span>
              </div>
              <h3>{title}</h3>
              <p>{body}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="wrap section" id="features">
        <h2>Features</h2>
        <div className="grid md:grid-cols-2 gap-10">
          <div>
            {features.map(([title, body], i) => (
              <button
                key={title}
                aria-pressed={active === i}
                className="feature"
                onClick={() => setActive(i)}
              >
                <span className="flex justify-between items-center">
                  {title}
                  <ArrowRight size={20} />
                </span>
                {active === i && <span className="desc">{body}</span>}
              </button>
            ))}
          </div>
          <div className="panel preview" aria-live="polite">
            <div className="flex items-center gap-2 mb-5 muted">
              <FileText size={17} />
              Example · Online store
            </div>
            {feature[2].map((line, i) => (
              <div className="row" key={line}>
                {line}
                <span className="badge">{feature[3][i]}</span>
              </div>
            ))}
            <button className="link mt-6" onClick={onExample}>
              Explore example <ArrowUpRight size={16} />
            </button>
          </div>
        </div>
      </section>
      <section className="wrap section" id="faq">
        <h2>Frequently asked questions</h2>
        {faqs.map(([q, a]) => (
          <details key={q}>
            <summary>
              {q}
              <Plus size={20} />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
      <footer className="wrap flex items-center justify-between py-10">
        <Logo />
        <a href="#new" className="link">
          Start a project <ArrowRight size={16} />
        </a>
      </footer>
    </main>
  )
}
