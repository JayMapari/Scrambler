import {
  brief,
  effectiveStatus,
  formatActor,
  needsClarification,
  requirementText,
  summarizeSource,
  versionNumberForIndex,
  type Project,
} from './model.ts'

export interface ReportEntry {
  text: string
  detail?: string
  answer?: string
  decision?: string
  accepted?: boolean
}
export interface ReportSection { title: string; entries: ReportEntry[] }
export type Report = ReturnType<typeof buildReport>

// The screen, print view and downloads always use exactly this snapshot.
export function buildReport(
  project: Project,
  version: number,
  handoff: boolean,
  displayVersion?: number,
  formatName: (actor?: string) => string = (actor) => formatActor(actor),
) {
  const revision = project.history[version]
  const { items, questions } = revision
  const fmtV = (rev?: number) =>
    rev ? (displayVersion === undefined ? rev : versionNumberForIndex(project.history, rev - 1)) : rev
  const open: ReportEntry[] = []
  const replies: ReportEntry[] = []
  const linked = new Set<number>()
  for (const [i, q] of questions.entries()) {
    const targets = q.related === undefined ? [q.item] : [q.item, q.related]
    targets.forEach(id => linked.add(id))
    const detail = [
      'Q' + (i + 1), q.type, targets.map(id => 'R' + (id + 1)).join(' + '),
      q.parent === undefined ? '' : 'Follow-up to Q' + (q.parent + 1),
      q.askedVersion ? (q.generated ? 'AI review v' : 'Asked in v') + fmtV(q.askedVersion) : '', formatName(q.askedBy),
    ].filter(Boolean).join(' · ')
    if (!q.answer) {
      open.push({ text: (open.length + 1) + '. ' + q.prompt, detail })
      continue
    }
    const decision = [
      q.answeredBy && `Answered by ${formatName(q.answeredBy)} in v${fmtV(q.answeredVersion)}`,
      q.acceptedBy ? `Accepted by ${formatName(q.acceptedBy)} in v${fmtV(q.acceptedVersion)}` :
        needsClarification(q) ? 'Needs clarification' : 'Awaiting review',
      q.assessment && `AI review v${fmtV(q.assessment.version)} · ${q.assessment.result} · ${q.assessment.reason}`,
    ].filter(Boolean).join(' · ')
    replies.push({ text: q.prompt, answer: q.answer, detail, decision, accepted: !!q.acceptedBy })
  }
  const sections: ReportSection[] = []
  const add = (title: string, entries: ReportEntry[]) => {
    if (entries.length) sections.push({ title, entries })
  }
  if (!handoff) {
    for (const [title, lines] of brief(project, version)) {
      if (!['Open questions', 'Clarifications', 'Source description'].includes(title))
        add(title, lines.map(text => ({ text })))
    }
  }
  add('Clarifications', replies)
  add('Open questions', open)
  if (linked.size) {
    add('Linked requirements', [...linked].sort((a, b) => a - b).map(id => ({
      text: `R${id + 1} · ${requirementText(items[id], questions)}`,
      detail: items[id].category + ' · ' + items[id].status,
    })))
  } else if (handoff) {
    add('Questions', [{ text: 'No questions were recorded in this version.' }])
  }
  if (!handoff) {
    add('Source description', summarizeSource(project.source).map(text => ({ text })))
    for (const update of revision.updates ?? []) {
      add('Client update v' + update.version, summarizeSource(update.text).map(text => ({ text })))
    }
  }
  const accepted = replies.filter(q => q.accepted).length
  const flagged = questions.filter(needsClarification).length
  const shownVersion = displayVersion ?? version + 1
  const title = (handoff ? 'Developer handoff' : 'Project brief') + ' v' + shownVersion
  const metrics = [
    { label: 'Open questions', count: open.length },
    { label: 'Awaiting review', count: replies.length - accepted - flagged },
    { label: 'Accepted answers', count: accepted },
    flagged ? { label: 'Flagged answers', count: flagged } :
      { label: 'Confirmed scope', count: items.filter(item => effectiveStatus(item) === 'Confirmed').length },
  ]
  return {
    name: project.name, title, sections, metrics,
    author: formatName(revision.actor) + ' · ' + new Date(revision.time).toLocaleString(),
    change: !version ? 'Initial requirements and questions' :
      revision.change === 'Requirements reviewed' ? revision.after : revision.change,
  }
}
