import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  FolderOpen,
  Menu,
  X,
  Plus,
  ScanText,
  MessagesSquare,
  ListChecks,
} from './icons'

export function Logo() {
  return (
    <a href="#" className="brand inline-flex items-center gap-2.5">
      <img src="/mark.svg" width="33" height="33" alt="" />
      Scrambler
    </a>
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
    'Start with notes from a meeting, a client email, or a few sentences about what you want to build. Include exclusions and dates if you know them.',
  ],
  [
    'How does the analysis work?',
    'This first version uses local rules to split statements, flag common ambiguities, and suggest questions. It can miss context, so review the results before confirming any requirement.',
  ],
  [
    'Where are my projects saved?',
    'Projects and decision history stay in this browser on this device. Clearing site data removes them. Export a brief to keep a separate copy.',
  ],
  [
    'Can I share the brief with my team?',
    'Yes. Open the Brief tab in a project and download a Word document or use Print to save a PDF. Open questions and proposals are listed separately from approved work.',
  ],
]

export function Landing({ onExample }: { onExample: () => void }) {
  const [menu, setMenu] = useState(false)
  const [active, setActive] = useState(0)
  const feature = features[active]
  return (
    <main>
      <section className="hero">
        <div className="wave" aria-hidden="true">
          <img src="/looper.svg" alt="" />
        </div>
        <header className="topbar wrap">
          <Logo />
          <nav id="site-nav" className={menu ? 'open' : ''} onClick={() => setMenu(false)}>
            <a href="#how-it-works">How it works</a>
            <a href="#features">Features</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="flex gap-3 items-center justify-self-end">
            <a className="btn small" href="#projects">
              <FolderOpen size={17} />
              My projects
            </a>
            <button
              className="md:hidden"
              aria-label="Toggle navigation"
              aria-controls="site-nav"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </header>
        <div className="pitch">
          <h1>
            <span className="gradient">From rough ideas</span>
            <br />
            to clear requirements.
          </h1>
          <p>
            Scrambler turns messy project descriptions into structured briefs with clear scope,
            focused questions, and testable acceptance criteria.
          </p>
          <div className="actions flex justify-center">
            <a href="#new" className="btn primary">
              Start a project <ArrowRight size={19} />
            </a>
            <button onClick={onExample} className="btn">
              <FileText size={18} />
              View example
            </button>
          </div>
        </div>
      </section>
      <section className="wrap section" id="how-it-works">
        <h2>How it works</h2>
        <div className="grid md:grid-cols-3 gap-10">
          {steps.map(([Icon, title, body], i) => (
            <article key={title}>
              <div className="flex items-center justify-between mb-6">
                <Icon color="#a68aff" size={30} />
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
