import { Check, ChevronDown, ChevronRight, CircleHelp, Link2, Sparkles, X } from "lucide-react";
import type { Requirement, RequirementAction, RequirementStatus } from "../types";
import { ActionButton } from "./ActionButton";
import { ClarificationFlow } from "./ClarificationFlow";
import { StatusPill } from "./StatusPill";
import { getClarificationFlow } from "../data/clarifications";

interface RequirementRowProps {
  requirement: Requirement;
  status: RequirementStatus;
  ordinal: number;
  expanded: boolean;
  active: boolean;
  clarificationOpen: boolean;
  onToggle: () => void;
  onAction: (action: RequirementAction) => void;
  onQuestionSave: (summary: string) => void;
  onQuestionCancel: () => void;
}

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

function actionFor(status: RequirementStatus): {
  label: string;
  action: RequirementAction;
  icon: "check" | "question" | "sparkles";
} {
  if (status === "Assumed") return { label: "Propose for client approval", action: "propose", icon: "sparkles" };
  if (status === "Excluded" || status === "Unmentioned") {
    return { label: "Propose for review", action: "propose", icon: "sparkles" };
  }
  return { label: "Draft client question", action: "question", icon: "question" };
}

export function RequirementRow({
  requirement,
  status,
  ordinal,
  expanded,
  active,
  clarificationOpen,
  onToggle,
  onAction,
  onQuestionSave,
  onQuestionCancel,
}: RequirementRowProps) {
  const hasSource = requirement.sourceIds.length > 0;
  const primaryAction = actionFor(status);
  const clarificationFlow = getClarificationFlow(requirement.id);

  return (
    <article
      data-requirement-id={requirement.id}
      className={`overflow-hidden rounded-lg border bg-surface transition-colors duration-150 ${borderClasses[status]} ${active ? "shadow-sm ring-1 ring-accent-violet/15" : ""}`}
    >
      <button
        type="button"
        data-requirement-trigger
        aria-expanded={expanded}
        aria-controls={`requirement-details-${requirement.id}`}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-page/60 sm:px-3"
      >
        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-page text-[9px] font-semibold text-ink-secondary" aria-hidden="true">
          {String(ordinal).padStart(2, "0")}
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
          {status === "Proposed" && (
            <p className="mt-3 rounded-lg border border-status-proposed/20 bg-status-proposed-tint px-3 py-2 text-[11px] leading-relaxed text-status-proposed">
              This item stays Proposed until the client approves it. Record the client’s decision below.
            </p>
          )}
          {clarificationOpen && clarificationFlow ? (
            <ClarificationFlow
              flow={clarificationFlow}
              onSave={onQuestionSave}
              onCancel={onQuestionCancel}
            />
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {status === "Proposed" ? (
                <>
                  <ActionButton variant="primary" onClick={() => onAction("approve")}>
                    <Check size={14} aria-hidden="true" />
                    Approve
                  </ActionButton>
                  <ActionButton variant="danger" onClick={() => onAction("reject")}>
                    <X size={14} aria-hidden="true" />
                    Reject
                  </ActionButton>
                </>
              ) : status === "Confirmed" ? (
                <span className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-status-confirmed-tint px-3 text-xs font-semibold text-status-confirmed">
                  <Check size={14} aria-hidden="true" />
                  Confirmed after client approval
                </span>
              ) : (
                <ActionButton variant="primary" onClick={() => onAction(primaryAction.action)}>
                  {primaryAction.icon === "check" && <Check size={14} aria-hidden="true" />}
                  {primaryAction.icon === "question" && <CircleHelp size={14} aria-hidden="true" />}
                  {primaryAction.icon === "sparkles" && <Sparkles size={14} aria-hidden="true" />}
                  {primaryAction.label}
                </ActionButton>
              )}
            </div>
          )}
          <div className={`flex flex-wrap gap-2 ${clarificationOpen && clarificationFlow ? "mt-2" : "mt-3"}`}>
            <ActionButton variant="secondary" onClick={() => onAction("source")} disabled={!hasSource}>
              <Link2 size={13} aria-hidden="true" />
              View source
            </ActionButton>
          </div>
        </div>
      )}
    </article>
  );
}
