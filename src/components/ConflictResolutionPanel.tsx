import { AlertTriangle, ArrowRight, Check, CalendarClock } from "lucide-react";
import type { RequirementStatus, SourceSentence } from "../types";
import { ActionButton } from "./ActionButton";
import { ClarificationFlow } from "./ClarificationFlow";
import type { ClarificationFlowDefinition } from "../data/clarifications";
import { StatusPill } from "./StatusPill";

interface ConflictResolutionPanelProps {
  status: RequirementStatus;
  sources: SourceSentence[];
  resolution: string | null;
  clarificationFlow: ClarificationFlowDefinition;
  clarificationOpen: boolean;
  onResolve: () => void;
  onAskClient: () => void;
  onQuestionSave: (summary: string) => void;
  onQuestionCancel: () => void;
}

export function ConflictResolutionPanel({
  status,
  sources,
  resolution,
  clarificationFlow,
  clarificationOpen,
  onResolve,
  onAskClient,
  onQuestionSave,
  onQuestionCancel,
}: ConflictResolutionPanelProps) {
  const resolved = status === "Confirmed";

  return (
    <section aria-labelledby="conflict-resolution-heading" className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-soft">
      <div className="border-b border-line px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`grid size-8 place-items-center rounded-lg ${resolved ? "bg-status-confirmed-tint text-status-confirmed" : "bg-status-conflicting-tint text-status-conflicting"}`}>
              {resolved ? <Check size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
            </span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-accent-violet">Schedule review</p>
              <h2 id="conflict-resolution-heading" className="text-base font-bold tracking-[-0.025em]">
                {resolved ? "Conflict resolved" : "Possible conflict"}
              </h2>
            </div>
          </div>
          <StatusPill status={status} />
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink-secondary">
          {resolved
            ? "A user recorded the client’s decision in this local preview. This date decision does not approve any separate Proposed requirement."
            : "The requested Friday launch comes before the client’s Monday content delivery. Confirm the plan before treating either date as settled."}
        </p>
      </div>

      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink-primary">Client statements</h3>
          {!resolved && (
            <span className="inline-flex min-h-6 items-center gap-1.5 rounded-full border border-status-conflicting/25 bg-status-conflicting-tint px-2.5 py-1 text-[10px] font-semibold text-status-conflicting">
              <AlertTriangle size={12} aria-hidden="true" />
              High severity
            </span>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {sources.map((source, index) => (
            <article key={source.id} className="rounded-lg border border-line bg-page p-3">
              <div className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.1em] text-ink-secondary">
                <CalendarClock size={13} className="text-accent-indigo" aria-hidden="true" />
                {index === 0 ? "Launch date" : "Content delivery"}
              </div>
              <p className="font-client text-sm leading-relaxed text-ink-primary">“{source.text}”</p>
            </article>
          ))}
        </div>

        <div className="mt-4 rounded-lg border border-status-conflicting/25 bg-status-conflicting-tint/50 px-3 py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-status-conflicting">Why it needs a decision</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-primary">
            The team cannot prepare the client’s supplied product content by Friday if it is not delivered until Monday. A launch date or content plan needs to change.
          </p>
        </div>

        {resolved ? (
          <div className="mt-4 rounded-lg border border-status-confirmed/25 bg-status-confirmed-tint px-3 py-3" role="status">
            <p className="text-xs font-bold text-status-confirmed">Recorded client decision</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-primary">{resolution}</p>
          </div>
        ) : (
          <div className="mt-4">
            <p className="text-xs font-bold text-ink-primary">Choose how to resolve this possible conflict</p>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">The direct resolution records an explicit client decision. It does not approve other requirements automatically.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton variant="primary" onClick={onResolve} className="whitespace-normal text-left">
                <Check size={13} className="shrink-0" aria-hidden="true" />
                Record client decision: launch after content arrives
              </ActionButton>
              <ActionButton variant="secondary" onClick={onAskClient}>
                <ArrowRight size={13} aria-hidden="true" />
                Ask client which date takes priority
              </ActionButton>
            </div>
          </div>
        )}

        {clarificationOpen && (
          <ClarificationFlow flow={clarificationFlow} onSave={onQuestionSave} onCancel={onQuestionCancel} />
        )}
      </div>
    </section>
  );
}
