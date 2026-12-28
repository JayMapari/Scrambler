import { Check, ChevronDown, ChevronRight, CircleHelp, Link2, Sparkles } from "lucide-react";
import type { Requirement, RequirementStatus, SectionId } from "../types";
import { StatusPill } from "./StatusPill";

type ActionKind = "confirm" | "propose" | "question" | "source";

interface RequirementPanelProps {
  section: SectionId;
  requirements: Requirement[];
  statusFor: (requirement: Requirement) => RequirementStatus;
  expandedId: string | null;
  activeId: string | null;
  onToggle: (requirement: Requirement) => void;
  onAction: (requirement: Requirement, action: ActionKind) => void;
}

const sectionCopy: Record<SectionId, { title: string; description: string }> = {
  requirements: {
    title: "Structured requirements",
    description: "Review each item before it becomes part of the approved brief.",
  },
  questions: {
    title: "Open questions",
    description: "These details need a client answer or a reviewer decision.",
  },
  conflicts: {
    title: "Conflicts to resolve",
    description: "Review statements that cannot all be true at the same time.",
  },
  history: {
    title: "Decision history",
    description: "A sample trail of explicit reviewer actions in this preview.",
  },
};

const borderClasses: Record<RequirementStatus, string> = {
  Confirmed: "border-status-confirmed/35 border-solid",
  Assumed: "border-status-assumed/40 border-dashed",
  Proposed: "border-status-proposed/40 border-dashed",
  Missing: "border-status-missing/40 border-dotted",
  Ambiguous: "border-status-ambiguous/40 border-dotted",
  Conflicting: "border-status-conflicting/35 border-solid",
  Excluded: "border-status-excluded/35 border-solid",
  Unmentioned: "border-status-unmentioned/35 border-dotted",
};

function actionFor(status: RequirementStatus): { label: string; action: ActionKind; icon: "check" | "question" | "sparkles" } {
  if (status === "Assumed") return { label: "Confirm assumption", action: "confirm", icon: "check" };
  if (status === "Proposed") return { label: "Confirm proposal", action: "confirm", icon: "check" };
  if (status === "Excluded" || status === "Unmentioned") {
    return { label: "Propose for review", action: "propose", icon: "sparkles" };
  }
  return { label: "Draft client question", action: "question", icon: "question" };
}

export function RequirementPanel({
  section,
  requirements,
  statusFor,
  expandedId,
  activeId,
  onToggle,
  onAction,
}: RequirementPanelProps) {
  const copy = sectionCopy[section];

  return (
    <section aria-labelledby="requirements-heading" className="min-w-0 rounded-xl border border-line bg-surface shadow-soft">
      <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <h2 id="requirements-heading" className="text-base font-bold tracking-[-0.025em]">{copy.title}</h2>
            <span className="rounded-md bg-page px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">{requirements.length}</span>
          </div>
          <p className="max-w-lg text-xs leading-relaxed text-ink-secondary">{copy.description}</p>
        </div>
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[10px] font-semibold text-ink-secondary">
          <Sparkles size={12} className="text-accent-violet" aria-hidden="true" />
          AI suggestions need review
        </span>
      </div>

      <div className="app-scrollbar max-h-[calc(100vh-270px)] min-h-[340px] space-y-2 overflow-y-auto p-3 sm:p-4">
        {requirements.length === 0 ? (
          <div className="grid min-h-56 place-items-center rounded-lg border border-dashed border-line bg-page/60 p-6 text-center">
            <div>
              <CircleHelp size={22} className="mx-auto mb-2 text-ink-secondary" aria-hidden="true" />
              <p className="text-sm font-semibold">Nothing to review here</p>
              <p className="mt-1 text-xs text-ink-secondary">There are no sample items in this section.</p>
            </div>
          </div>
        ) : (
          requirements.map((requirement, index) => {
            const status = statusFor(requirement);
            const expanded = expandedId === requirement.id;
            const active = activeId === requirement.id;
            const primaryAction = actionFor(status);
            const hasSource = requirement.sourceIds.length > 0;
            return (
              <article
                key={requirement.id}
                className={`overflow-hidden rounded-lg border bg-surface transition-colors duration-150 ${borderClasses[status]} ${active ? "shadow-sm ring-1 ring-accent-violet/15" : ""}`}
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`requirement-details-${requirement.id}`}
                  onClick={() => onToggle(requirement)}
                  className="flex min-h-11 w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-page/60 sm:px-3"
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-md bg-page text-[9px] font-semibold text-ink-secondary" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold leading-4 text-ink-primary">{requirement.title}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-[9px] leading-3 text-ink-secondary">
                      <Link2 size={10} aria-hidden="true" />
                      {hasSource ? `${requirement.sourceIds.length} source ${requirement.sourceIds.length === 1 ? "sentence" : "sentences"}` : "No source in request"}
                    </span>
                  </span>
                  <StatusPill status={status} />
                  {expanded ? (
                    <ChevronDown size={16} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                  ) : (
                    <ChevronRight size={16} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                  )}
                </button>

                {expanded && (
                  <div id={`requirement-details-${requirement.id}`} className="border-t border-line bg-page/45 px-3.5 py-3 sm:px-4">
                    <p className="text-xs leading-relaxed text-ink-primary">{requirement.explanation}</p>
                    <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">{requirement.followUp}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {status === "Confirmed" ? (
                        <span className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-status-confirmed-tint px-3 text-xs font-semibold text-status-confirmed">
                          <Check size={14} aria-hidden="true" />
                          Confirmed by a sample reviewer
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onAction(requirement, primaryAction.action)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-button-start to-accent-indigo px-3 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 active:brightness-95"
                        >
                          {primaryAction.icon === "check" && <Check size={14} aria-hidden="true" />}
                          {primaryAction.icon === "question" && <CircleHelp size={14} aria-hidden="true" />}
                          {primaryAction.icon === "sparkles" && <Sparkles size={14} aria-hidden="true" />}
                          {primaryAction.label}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onAction(requirement, "source")}
                        disabled={!hasSource}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink-secondary transition hover:bg-page hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Link2 size={13} aria-hidden="true" />
                        View source
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
